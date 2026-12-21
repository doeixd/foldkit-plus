/** Limits, literal copying and arity checks shared by artifact encode, decode and bundles. */
import { Effect } from 'effect'
import { caseProblem, coreArity } from './build.js'
import * as Node from './node.js'
import { readFieldHoldDescriptor } from './nodeKey.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  DEFAULT_LIMITS,
  UnsupportedNodeError,
  type ArtifactLimits,
  type PortableLiteral,
} from './artifactSchema.js'
import { isPlainObject } from './plain.js'

export const resolveLimits = (limits?: Partial<ArtifactLimits>): ArtifactLimits => ({
  maxDepth: limits?.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  maxNodes: limits?.maxNodes ?? DEFAULT_LIMITS.maxNodes,
  maxStringLength: limits?.maxStringLength ?? DEFAULT_LIMITS.maxStringLength,
})

/**
 * Walk a raw wire value once, bounding every string, object key, total value
 * count, and nesting depth, rejecting non-plain class instances and catching
 * throwing getters into typed decode errors, and returning a fresh plain
 * snapshot so later Schema decoding never re-reads caller getters.
 */
export const boundJson = (
  value: unknown,
  limits: ArtifactLimits,
  from = 0,
  presetCodecVersion = false,
): Effect.Effect<unknown, ArtifactLimitError | ArtifactDecodeError> => {
  const maxJsonValues = Math.max(limits.maxNodes * 32, 512)
  let visited = 0
  let failure: ArtifactLimitError | ArtifactDecodeError | undefined
  let lastHeight = 0
  const active = new Set<object>()
  const memo = new Map<
    object,
    { readonly value: unknown; readonly cost: number; readonly height: number }
  >()
  const fail = (err: ArtifactLimitError | ArtifactDecodeError): undefined => {
    failure ??= err
    return undefined
  }
  const unreadable = () =>
    fail(new ArtifactDecodeError({ phase: 'schema', path: '$', detail: 'unreadable wire value' }))
  const checkString = (text: string): boolean => {
    visited++
    if (visited > maxJsonValues) {
      fail(new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited }))
      return false
    }
    if (text.length > limits.maxStringLength) {
      fail(
        new ArtifactLimitError({
          kind: 'string',
          limit: limits.maxStringLength,
          actual: text.length,
        }),
      )
      return false
    }
    return true
  }
  const visit = (at: unknown, depth: number): unknown => {
    const startVisited = visited
    lastHeight = 0
    visited++
    if (visited > maxJsonValues) {
      return fail(new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited }))
    }
    if (typeof at === 'string') {
      if (at.length > limits.maxStringLength) {
        return fail(
          new ArtifactLimitError({
            kind: 'string',
            limit: limits.maxStringLength,
            actual: at.length,
          }),
        )
      }
      return at
    }
    if (at === null || typeof at !== 'object') return at
    if (active.has(at)) {
      return fail(
        new ArtifactDecodeError({
          phase: 'schema',
          path: '$',
          detail: 'cyclic wire value is not valid JSON',
        }),
      )
    }
    const cached = memo.get(at)
    if (cached !== undefined) {
      if (depth + cached.height > limits.maxDepth) {
        return fail(
          new ArtifactLimitError({
            kind: 'depth',
            limit: limits.maxDepth,
            actual: depth + cached.height,
          }),
        )
      }
      visited += cached.cost - 1
      if (visited > maxJsonValues) {
        return fail(
          new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited }),
        )
      }
      lastHeight = cached.height
      return cached.value
    }
    if (depth > limits.maxDepth) {
      return fail(new ArtifactLimitError({ kind: 'depth', limit: limits.maxDepth, actual: depth }))
    }
    active.add(at)
    try {
      const finish = (out: unknown, height: number, cacheable = true): unknown => {
        if (failure === undefined && cacheable) {
          memo.set(at, { value: out, cost: visited - startVisited, height })
        }
        lastHeight = height
        return out
      }
      let isArr: boolean
      try {
        isArr = Array.isArray(at)
      } catch {
        return unreadable()
      }
      if (isArr) {
        let rawLength: unknown
        try {
          rawLength = Reflect.get(at, 'length')
        } catch {
          return unreadable()
        }
        if (typeof rawLength !== 'number' || !Number.isSafeInteger(rawLength) || rawLength < 0) {
          return unreadable()
        }
        if (rawLength > maxJsonValues - visited) {
          return fail(
            new ArtifactLimitError({
              kind: 'nodes',
              limit: maxJsonValues,
              actual: visited + rawLength,
            }),
          )
        }
        const out: Array<unknown> = []
        let height = 0
        for (let i = 0; i < rawLength; i++) {
          let item: unknown
          try {
            item = Reflect.get(at, i)
          } catch {
            return unreadable()
          }
          const copied = visit(item, depth + 1)
          if (failure !== undefined) return undefined
          if (item !== null && typeof item === 'object') height = Math.max(height, lastHeight + 1)
          out.push(copied)
        }
        return finish(out, height)
      }
      let plain: boolean
      try {
        plain = isPlainObject(at)
      } catch {
        return unreadable()
      }
      if (!plain) {
        return fail(
          new ArtifactDecodeError({
            phase: 'schema',
            path: '$',
            detail: 'non-plain object is not valid wire JSON',
          }),
        )
      }
      let keys: ReadonlyArray<string>
      try {
        keys = Object.keys(at)
      } catch {
        return unreadable()
      }
      const out: Record<string, unknown> = {}
      let height = 0
      const isRoot = depth === from
      if (isRoot && presetCodecVersion) {
        if (!checkString('codecVersion')) return undefined
        visited++
        if (visited > maxJsonValues) {
          return fail(
            new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited }),
          )
        }
        Object.defineProperty(out, 'codecVersion', {
          value: CODEC_VERSION,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      for (const key of keys) {
        if (isRoot && presetCodecVersion && key === 'codecVersion') continue
        if (!checkString(key)) return undefined
        let field: unknown
        try {
          field = (at as Readonly<Record<string, unknown>>)[key]
        } catch {
          return unreadable()
        }
        const copied = visit(field, depth + 1)
        if (failure !== undefined) return undefined
        if (field !== null && typeof field === 'object') height = Math.max(height, lastHeight + 1)
        Object.defineProperty(out, key, {
          value: copied,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      return finish(out, height, !(isRoot && presetCodecVersion))
    } finally {
      active.delete(at)
    }
  }
  const copied = visit(value, from)
  return failure === undefined ? Effect.succeed(copied) : Effect.fail(failure)
}

export const setOwn = (
  target: Record<string, PortableLiteral>,
  key: string,
  value: PortableLiteral,
): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

/** What copying a literal checks: the depth of each value inside it and the length of each string. */
interface LiteralBudget {
  readonly node: (depth: number) => Effect.Effect<void, ArtifactLimitError>
  readonly string: (value: string) => Effect.Effect<void, ArtifactLimitError>
}

export const copyLiteral = (
  value: unknown,
  depth: number,
  budget: LiteralBudget,
): Effect.Effect<PortableLiteral, UnsupportedNodeError | ArtifactLimitError> =>
  Effect.gen(function* () {
    yield* budget.node(depth)
    if (value === null || typeof value === 'boolean') return value
    if (typeof value === 'string') {
      yield* budget.string(value)
      return value
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        return yield* Effect.fail(
          new UnsupportedNodeError({
            nodeTag: 'Lit',
            detail: `non-finite number literal (${String(value)}) is not portable`,
          }),
        )
      }
      if (Object.is(value, -0)) {
        return yield* Effect.fail(
          new UnsupportedNodeError({
            nodeTag: 'Lit',
            detail: 'negative zero (-0) literal is not portable across JSON codecs',
          }),
        )
      }
      return value
    }
    if (Array.isArray(value)) {
      const desc = readFieldHoldDescriptor(value)
      const items = yield* Effect.forEach(value, item => copyLiteral(item, depth + 1, budget))
      if (desc === undefined) return items
      const padded = items.length === 2 ? [...items, false] : items
      return [...padded, yield* copyLiteral(desc, depth + 1, budget)]
    }
    if (typeof value === 'object' && isPlainObject(value)) {
      const out: Record<string, PortableLiteral> = {}
      const record = value as Readonly<Record<string, unknown>>
      for (const key of Object.keys(record)) {
        yield* budget.string(key)
        setOwn(out, key, yield* copyLiteral(record[key], depth + 1, budget))
      }
      return out
    }
    return yield* Effect.fail(
      new UnsupportedNodeError({
        nodeTag: 'Lit',
        detail: `literal of type ${typeof value} is not portable`,
      }),
    )
  })

/** The case labels of a `Match` on `on` as its builder checks them (`caseProblem`), the same on encode and decode. */
export const checkCaseLabels = (
  on: Node.Node,
  labels: ReadonlyArray<string>,
): Effect.Effect<void, ArtifactDecodeError> => {
  const problem = caseProblem(on, labels, false)
  return problem === undefined
    ? Effect.void
    : Effect.fail(
        new ArtifactDecodeError({ phase: 'schema', path: 'Match.cases', detail: problem }),
      )
}

/**
 * Whether `args` are a call of `op` in its record form: `arr.append(list,
 * fields, ...values)` and `rec.make(fields, ...values)`, the field list a
 * literal last of the operator's own arguments, one value after it per field.
 */
const recordForm = (op: Node.Op, args: ReadonlyArray<Node.Node>): boolean => {
  if (op.id !== 'arr.append' && op.id !== 'rec.make') return false
  const fields = args[coreArity[op.id] - 1]
  return (
    fields !== undefined &&
    Node.$is('Lit')(fields) &&
    Array.isArray(fields.value) &&
    fields.value.length === args.length - coreArity[op.id]
  )
}

export const checkArity = (
  op: Node.AnyOp,
  args: ReadonlyArray<Node.Node>,
): Effect.Effect<void, ArtifactDecodeError> => {
  const foreign = Node.isForeign(op)
  const expected = foreign ? op.args?.length : coreArity[op.id]
  const actual = args.length
  if (expected === undefined || actual === expected || (!foreign && recordForm(op, args))) {
    return Effect.void
  }
  const name = foreign ? Node.foreignName(op) : op.id
  return Effect.fail(
    new ArtifactDecodeError({
      phase: 'arity',
      path: name,
      detail: `${foreign ? 'foreign' : 'core'} operator "${name}" expects ${expected} argument(s), got ${actual}`,
    }),
  )
}
