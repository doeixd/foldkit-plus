/** Limits, literal copying and arity checks shared by artifact encode, decode and bundles. */
import { Effect } from 'effect'
import { caseProblem, coreArity } from './build.js'
import * as Node from './node.js'
import { readFieldHold } from './fieldHold.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  UnsupportedNodeError,
  type ArtifactLimits,
  type PortableLiteral,
} from './artifactSchema.js'
import { isPlainObject } from './platform.js'
import { MOST_NESTED } from './termLimits.js'
import { describeRefusal, takeWire, type Taken, type WireRefusal } from './wireTake.js'

const LIMIT_KINDS = { maxDepth: 'depth', maxValues: 'nodes', maxString: 'string' } as const

/** How a refusal at the way in is reported by every decoder of `/artifact`. */
export const wireRefused = (refusal: WireRefusal): ArtifactLimitError | ArtifactDecodeError =>
  'limit' in refusal
    ? new ArtifactLimitError({
        kind: LIMIT_KINDS[refusal.kind],
        limit: refusal.limit,
        actual: refusal.actual,
      })
    : new ArtifactDecodeError({ phase: 'schema', path: '$', detail: describeRefusal(refusal) })

/**
 * An artifact's or a bundle's one copy (`takeWire`), within what `limits`
 * allow its nodes: an entry's fields sit three levels in (`$.nodes[i].value`),
 * so nesting counts from there. Where `versionRead`, the caller has read
 * `codecVersion` and found it this one's, and it is not read again.
 */
export const takeArtifact = (
  raw: unknown,
  limits: ArtifactLimits,
  versionRead = false,
): Effect.Effect<Taken, ArtifactLimitError | ArtifactDecodeError> => {
  const got = takeWire(
    raw,
    {
      // Only a literal, or what a path says of its Schema, nests: a term's own depth is counted by its table.
      maxDepth: Math.min(limits.maxDepth, MOST_NESTED),
      maxValues: Math.max(limits.maxNodes * 32, 512),
      // Format keys and digests pass under a tiny limit; `boundStrings` holds a user's text to the limit itself.
      maxString: Math.max(limits.maxStringLength, 80),
    },
    -3,
    versionRead ? { key: 'codecVersion', value: CODEC_VERSION } : undefined,
  )
  return 'taken' in got ? Effect.succeed(got.taken) : Effect.fail(wireRefused(got.refusal))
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
      const desc = readFieldHold(value)?.descriptor
      const items = yield* Effect.forEach(value, item => copyLiteral(item, depth + 1, budget))
      if (desc === undefined) return items
      const padded = items.length === 2 ? [...items, false] : items
      return [...padded, yield* copyLiteral(desc, depth + 1, budget)]
    }
    if (typeof value === 'object' && isPlainObject(value)) {
      // A key that is a symbol is the related rows' (`Relation.withRows`).
      if (Object.getOwnPropertySymbols(value).length > 0) {
        return yield* Effect.fail(
          new UnsupportedNodeError({
            nodeTag: 'Lit',
            detail:
              'a row that carries related rows (`Relation.withRows`) is not portable: written without them it would be another row',
          }),
        )
      }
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
