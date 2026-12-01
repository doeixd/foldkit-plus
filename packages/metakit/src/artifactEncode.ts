/** Encoding of `Expr` into portable artifacts. */
import { Effect, Match, Option } from 'effect'
import * as Node from './node.js'
import { format as formatPath, type Expr } from './path.js'
import {
  CODEC_VERSION,
  type ArtifactLimitError,
  type ArtifactDecodeError,
  type ArtifactLimits,
  type EncodeError,
  type PortableArtifactV1,
  type PortableNode,
  type PortableOpRef,
  type PortableRowsOver,
  UnsupportedNodeError,
} from './artifactSchema.js'
import {
  checkArity,
  checkCaseLabels,
  copyLiteral,
  makeBudget,
  opRefKey,
  resolveLimits,
} from './artifactWire.js'
import { Unhashable } from './hash.js'

export interface EncodeOptions {
  readonly limits?: Partial<ArtifactLimits>
}

/**
 * Encode an `Expr` into a versioned `PortableArtifactV1`.
 * Rejects `Opaque` nodes, non-portable literals (`NaN`, `Infinity`, `-0`,
 * functions, symbols, class instances), calls with the wrong arity, and
 * expressions exceeding `limits`.
 */
export const encodeExpr = (
  expr: Expr<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<PortableArtifactV1, EncodeError> =>
  Effect.suspend(() => {
    const budget = makeBudget(resolveLimits(options?.limits))
    const ops = new Map<string, PortableOpRef>()

    const recordOp = (ref: PortableOpRef): void => {
      ops.set(opRefKey(ref), ref)
    }

    // `scope` is the binders of the folds around the node, innermost last.
    const visit = (
      node: Node.Node,
      depth: number,
      scope: ReadonlyArray<Node.Binder>,
    ): Effect.Effect<PortableNode, EncodeError> =>
      Effect.gen(function* () {
        yield* budget.node(depth)
        const inner = (child: Node.Node) => visit(child, depth + 1, scope)
        return yield* Node.$match(node, {
          Lit: ({ value }) =>
            copyLiteral(value, depth, budget).pipe(
              Effect.map(v => ({ _tag: 'Lit' as const, value: v })),
            ),
          Path: ({ segments, bound }) =>
            Effect.gen(function* () {
              yield* budget.path(segments)
              if (bound === undefined) return { _tag: 'Path' as const, segments: [...segments] }
              const index = scope.lastIndexOf(bound)
              if (index === -1) {
                return yield* Effect.fail(
                  new UnsupportedNodeError({
                    nodeTag: 'Path',
                    detail: `path "${formatPath(segments)}" reads the element of a fold it is not inside`,
                  }),
                )
              }
              return {
                _tag: 'Path' as const,
                segments: [...segments],
                bound: scope.length - 1 - index,
              }
            }),
          Call: ({ op, args }) =>
            Effect.gen(function* () {
              yield* checkArity(op, args.length)
              const ref: PortableOpRef = Node.isForeign(op)
                ? { _tag: 'Foreign', id: op.id, version: op.version }
                : { _tag: 'Core', id: op.id }
              recordOp(ref)
              const encodedArgs = yield* Effect.forEach(args, arg => inner(arg))
              return { _tag: 'Call' as const, op: ref, args: encodedArgs }
            }),
          If: ({ cond, then: t, otherwise }) =>
            Effect.all([inner(cond), inner(t), inner(otherwise)]).pipe(
              Effect.map(([c, th, el]) => ({
                _tag: 'If' as const,
                cond: c,
                then: th,
                otherwise: el,
              })),
            ),
          Match: ({ on, cases, otherwise }) =>
            Effect.gen(function* () {
              yield* checkCaseLabels(
                on,
                cases.map(([label]) => label),
              )
              const encodedOn = yield* inner(on)
              const encodedCases = yield* Effect.forEach(cases, ([label, branch]) =>
                Effect.gen(function* () {
                  yield* budget.string(label)
                  return [label, yield* inner(branch)] as const
                }),
              )
              const encodedOtherwise = Option.isSome(otherwise)
                ? yield* inner(otherwise.value)
                : undefined
              return {
                _tag: 'Match' as const,
                on: encodedOn,
                cases: encodedCases,
                ...(encodedOtherwise === undefined ? {} : { otherwise: encodedOtherwise }),
              }
            }),
          Opaque: ({ name }) =>
            Effect.fail(
              new UnsupportedNodeError({
                nodeTag: 'Opaque',
                detail: `opaque node "${name}" cannot be serialized as a portable artifact`,
              }),
            ),
          Rows: rows =>
            Effect.gen(function* () {
              const body = (part: Node.Node) => visit(part, depth + 1, [...scope, rows.binder])
              const over: PortableRowsOver = yield* Node.RowsOver.$match(rows.over, {
                List: ({ list }) =>
                  inner(list).pipe(Effect.map(l => ({ _tag: 'List' as const, list: l }))),
                Related: ({ of, relation, cardinality }) =>
                  Effect.gen(function* () {
                    yield* budget.string(relation)
                    return {
                      _tag: 'Related' as const,
                      of: yield* inner(of),
                      relation,
                      ...(cardinality === undefined ? {} : { cardinality }),
                    }
                  }),
              })
              const where = Option.isSome(rows.where) ? yield* body(rows.where.value) : undefined
              const value = Option.isSome(rows.value) ? yield* body(rows.value.value) : undefined
              const set = yield* Effect.forEach(rows.set, ([field, v]) =>
                budget.string(field).pipe(
                  Effect.andThen(body(v)),
                  Effect.map(ev => [field, ev] as const),
                ),
              )
              if (rows.op !== undefined) {
                recordOp({ _tag: 'Foreign', id: rows.op.id, version: rows.op.version })
              }
              return {
                _tag: 'Rows' as const,
                fold: rows.fold.id,
                over,
                ...(where === undefined ? {} : { where }),
                ...(value === undefined ? {} : { value }),
                set,
                ...(rows.op === undefined
                  ? {}
                  : { op: { id: rows.op.id, version: rows.op.version } }),
              }
            }),
        })
      })

    return visit(expr.node, 0, []).pipe(
      Effect.map(node => ({
        codecVersion: CODEC_VERSION,
        node,
        requiredOps: [...ops.entries()]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([, ref]) => ref),
      })),
    )
  })

/** The encoder's refusals that mean "no hash", as `Unhashable`; a bound read outside its fold stays an error. */
const noHash = (error: UnsupportedNodeError): Unhashable | UnsupportedNodeError =>
  Match.value(error).pipe(
    Match.discriminatorsExhaustive('nodeTag')({
      Opaque: ({ detail }) => new Unhashable({ reason: 'opaque', detail }),
      Lit: ({ detail }) => new Unhashable({ reason: 'leaf', detail }),
      Path: () => error,
    }),
  )

/** `encodeExpr` for a hash: an `Opaque` node or a literal JSON cannot write fails as `Unhashable`. */
export const encodeForHash = (
  expr: Expr<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<PortableArtifactV1, Unhashable | EncodeError> =>
  encodeExpr(expr, options).pipe(
    Effect.catchTag('UnsupportedNodeError', error => Effect.fail(noHash(error))),
  )
