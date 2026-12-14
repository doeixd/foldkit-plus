/** Limits, literal copying and arity checks shared by artifact encode, decode and bundles. */
import { Effect } from 'effect'
import { caseProblem, coreArity } from './build.js'
import * as Node from './node.js'
import { readFieldHoldDescriptor } from './nodeKey.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  DEFAULT_LIMITS,
  UnsupportedNodeError,
  type ArtifactLimits,
  type PortableLiteral,
} from './artifactSchema.js'

export const resolveLimits = (limits?: Partial<ArtifactLimits>): ArtifactLimits => ({
  maxDepth: limits?.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  maxNodes: limits?.maxNodes ?? DEFAULT_LIMITS.maxNodes,
  maxStringLength: limits?.maxStringLength ?? DEFAULT_LIMITS.maxStringLength,
})

/**
 * Every string and object key of a raw wire value within `maxStringLength`,
 * its nesting within `maxDepth` levels below the root; read before any Schema
 * decodes it, so a hostile value cannot run the decoder deep. `from` is the
 * depth of the root, below zero where the levels that count start inside it.
 */
export const boundJson = (
  value: unknown,
  limits: ArtifactLimits,
  from = 0,
): Effect.Effect<void, ArtifactLimitError> => {
  const maxJsonValues = Math.max(limits.maxNodes * 32, 512)
  let visited = 0
  const visit = (at: unknown, depth: number): ArtifactLimitError | undefined => {
    visited++
    if (visited > maxJsonValues) {
      return new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited })
    }
    if (typeof at === 'string') {
      return at.length > limits.maxStringLength
        ? new ArtifactLimitError({
            kind: 'string',
            limit: limits.maxStringLength,
            actual: at.length,
          })
        : undefined
    }
    if (at === null || typeof at !== 'object') return undefined
    if (depth > limits.maxDepth) {
      return new ArtifactLimitError({ kind: 'depth', limit: limits.maxDepth, actual: depth })
    }
    if (Array.isArray(at)) {
      for (const item of at) {
        const failed = visit(item, depth + 1)
        if (failed !== undefined) return failed
      }
      return undefined
    }
    for (const [key, field] of Object.entries(at)) {
      const failed = visit(key, depth) ?? visit(field, depth + 1)
      if (failed !== undefined) return failed
    }
    return undefined
  }
  const failed = visit(value, from)
  return failed === undefined ? Effect.void : Effect.fail(failed)
}

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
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
export interface LiteralBudget {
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
