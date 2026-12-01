/** Limits, literal copying and arity checks shared by artifact encode, decode and canonical form. */
import { Effect, Match } from 'effect'
import { caseProblem, coreArity } from './build.js'
import * as Node from './node.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  DEFAULT_LIMITS,
  UnsupportedNodeError,
  type ArtifactLimits,
  type PortableLiteral,
  type PortableOpRef,
} from './artifactSchema.js'

export const resolveLimits = (limits?: Partial<ArtifactLimits>): ArtifactLimits => ({
  maxDepth: limits?.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  maxNodes: limits?.maxNodes ?? DEFAULT_LIMITS.maxNodes,
  maxStringLength: limits?.maxStringLength ?? DEFAULT_LIMITS.maxStringLength,
})

const checkLimit = (kind: ArtifactLimitError['kind'], limit: number, actual: number) =>
  actual > limit ? Effect.fail(new ArtifactLimitError({ kind, limit, actual })) : Effect.void

export const makeBudget = (limits: ArtifactLimits) => {
  let nodes = 0
  const depth = (actual: number) => checkLimit('depth', limits.maxDepth, actual)
  const node = (level: number) =>
    Effect.gen(function* () {
      yield* checkLimit('nodes', limits.maxNodes, ++nodes)
      yield* depth(level)
    })
  const string = (value: string) => checkLimit('string', limits.maxStringLength, value.length)
  const path = (segments: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* depth(segments.length)
      yield* Effect.forEach(segments, string, { discard: true })
    })
  return { node, string, path }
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

export const copyLiteral = (
  value: unknown,
  depth: number,
  budget: Pick<ReturnType<typeof makeBudget>, 'node' | 'string'>,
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
      return yield* Effect.forEach(value, item => copyLiteral(item, depth + 1, budget))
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

export const opRefKey = (ref: PortableOpRef): string =>
  Match.value(ref).pipe(
    Match.tags({
      Core: ({ id }) => `core:${id}`,
      Foreign: ({ id, version }) => `foreign:${id}@${version}`,
    }),
    Match.exhaustive,
  )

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
