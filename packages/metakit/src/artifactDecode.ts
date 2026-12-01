/** Decoding and validation of wire artifacts into typed `Expr`s. */
import { Effect, Match, Option, Schema, SchemaAST } from 'effect'
import { coreOps, isCoreOpId } from './build.js'
import * as Node from './node.js'
import type { AnyOperation } from './operation.js'
import { wrap } from './ops/core.js'
import { folds } from './ops/folds.js'
import { format as formatPath, type EnvOf, type Expr } from './path.js'
import {
  ArtifactDecodeError,
  CODEC_VERSION,
  DEFAULT_LIMITS,
  UnknownOperationError,
  UnsupportedNodeError,
  portableArtifactSchema,
  portableNodeSchema,
  type ArtifactError,
  type ArtifactLimits,
} from './artifactSchema.js'
import { emptyRegistry, type OperationRegistry } from './artifactRegistry.js'
import {
  checkArity,
  checkCaseLabels,
  copyLiteral,
  makeBudget,
  opRefKey,
  resolveLimits,
} from './artifactWire.js'
import {
  arrayElementAst,
  inferNodeKind,
  kindCompatible,
  kindOfAst,
  resolveAstSegments,
} from './artifactKinds.js'

/** Policy controlling which operators an externally received artifact may invoke. */
export interface AllowlistPolicy {
  /** Allowed core operator ids; omit to allow all closed-set core operators. */
  readonly core?: ReadonlySet<Node.CoreOpId> | ReadonlyArray<Node.CoreOpId>
  /** Allowed foreign operator names (`id@version`); empty by default when `allowlist` is passed. */
  readonly foreign?: ReadonlySet<string> | ReadonlyArray<string>
}

export interface DecodeBaseOptions<R extends Schema.Top> {
  /** Expected result Schema for the decoded expression. */
  readonly result: R
  /** Registry resolving foreign `(id, version)` calls. Defaults to `emptyRegistry` (core ops only). */
  readonly registry?: OperationRegistry
  /** Resource bounds enforced during decode. Defaults to `DEFAULT_LIMITS`. */
  readonly limits?: Partial<ArtifactLimits>
  /**
   * Operator allowlist. When omitted, all core operators and all operations
   * registered in `registry` are allowed. Pass `{ foreign: [] }` for a safe
   * core-only default on untrusted wire inputs.
   */
  readonly allowlist?: AllowlistPolicy
}

export interface DecodeEnvOptions<
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly env: Shape
}

export interface DecodeSchemaOptions<
  S extends Schema.Top,
  R extends Schema.Top,
> extends DecodeBaseOptions<R> {
  readonly schema: S
}

const toSet = <T>(
  input: ReadonlySet<T> | ReadonlyArray<T> | undefined,
): ReadonlySet<T> | undefined =>
  input === undefined ? undefined : input instanceof Set ? input : new Set(input)

const wireSchemaError = (detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path: '$', detail })

// Parse one level at a time so a recursive decode cannot run ahead of the budget.
const WireValue = Schema.Unknown.check(Schema.makeFilter(value => value !== undefined))
const decodeWireArtifact = Schema.decodeUnknownEffect(portableArtifactSchema(WireValue))
const decodeWireNode = Schema.decodeUnknownEffect(portableNodeSchema(WireValue, WireValue))

const decodeAgainstRoot = <Env, A>(
  raw: unknown,
  rootAst: SchemaAST.AST,
  resolveRootSegment: (segments: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>,
  options: DecodeBaseOptions<Schema.Top>,
): Effect.Effect<Expr<Env, A>, ArtifactError> =>
  Effect.gen(function* () {
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'codecVersion' in raw &&
      (raw as { readonly codecVersion: unknown }).codecVersion !== CODEC_VERSION
    ) {
      return yield* Effect.fail(
        new ArtifactDecodeError({
          phase: 'version',
          path: '$.codecVersion',
          detail: `unsupported codecVersion ${String((raw as { readonly codecVersion: unknown }).codecVersion)}; expected ${CODEC_VERSION}`,
        }),
      )
    }

    const budget = makeBudget(resolveLimits(options.limits))
    const artifact = yield* decodeWireArtifact(raw).pipe(
      Effect.mapError(err => wireSchemaError(String(err))),
    )

    const reg = options.registry ?? emptyRegistry
    const coreAllow = toSet(options.allowlist?.core)
    const foreignAllow =
      options.allowlist === undefined
        ? undefined
        : (toSet(options.allowlist.foreign) ?? new Set<string>())
    const actualOps = new Set<string>()

    const resolveForeign = (
      id: string,
      version: number,
    ): Effect.Effect<AnyOperation, UnknownOperationError> => {
      const key = Node.foreignName({ id, version })
      if (!Node.isForeignAllowed(key, foreignAllow)) {
        return Effect.fail(
          new UnknownOperationError({
            op: key,
            kind: 'foreign',
            detail: `foreign operation ${key} is not permitted by allowlist`,
          }),
        )
      }
      return Option.match(reg.resolve(id, version), {
        onNone: () =>
          Effect.fail(
            new UnknownOperationError({
              op: key,
              kind: 'foreign',
              detail: `foreign operation ${key} is not registered`,
            }),
          ),
        onSome: Effect.succeed,
      })
    }

    // `bound` is the folds around the node, innermost last: each one's binder and element Schema.
    const rebuild = (
      wireNode: unknown,
      depth: number,
      bound: ReadonlyArray<{
        readonly binder: Node.Binder
        readonly element: Option.Option<SchemaAST.AST>
      }>,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.gen(function* () {
        yield* budget.node(depth)
        const pnode = yield* decodeWireNode(wireNode).pipe(
          Effect.mapError(err => wireSchemaError(String(err))),
        )
        return yield* Match.value(pnode).pipe(
          Match.tags({
            Lit: ({ value }) =>
              copyLiteral(value, depth, budget).pipe(
                Effect.catchTag('UnsupportedNodeError', err =>
                  Effect.fail(wireSchemaError(err.detail)),
                ),
                Effect.map(literal => Node.Lit({ value: literal })),
              ),
            Path: ({ segments, bound: distance }) =>
              Effect.gen(function* () {
                yield* budget.path(segments)
                if (distance !== undefined) {
                  const fold = bound[bound.length - 1 - distance]
                  if (fold === undefined) {
                    return yield* Effect.fail(
                      new ArtifactDecodeError({
                        phase: 'scope',
                        path: formatPath(segments),
                        detail: `path "${formatPath(segments)}" reads the element of the fold ${distance} out, past the ${bound.length} it is inside`,
                      }),
                    )
                  }
                  const read = { segments: [...segments], bound: fold.binder }
                  if (Option.isNone(fold.element)) return Node.Path({ ...read, ast: Option.none() })
                  const resolved = resolveAstSegments(fold.element.value, segments)
                  if (Option.isNone(resolved)) {
                    return yield* Effect.fail(
                      new ArtifactDecodeError({
                        phase: 'scope',
                        path: formatPath(segments),
                        detail: `path "${formatPath(segments)}" is not a field of the element of the fold ${distance} out`,
                      }),
                    )
                  }
                  return Node.Path({ ...read, ast: resolved })
                }
                if (segments.length === 0) {
                  return Node.Path({ segments: [], ast: Option.some(rootAst) })
                }
                const resolved = resolveRootSegment(segments)
                if (Option.isNone(resolved)) {
                  return yield* Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'scope',
                      path: formatPath(segments),
                      detail: `path "${formatPath(segments)}" does not exist in the target environment Schema`,
                    }),
                  )
                }
                return Node.Path({ segments: [...segments], ast: resolved })
              }),
            Call: ({ op, args }) =>
              Effect.gen(function* () {
                actualOps.add(opRefKey(op))
                const resolvedOp: Node.AnyOp = yield* Match.value(op).pipe(
                  Match.tags({
                    Core: ({ id }) => {
                      if (!isCoreOpId(id)) {
                        return Effect.fail(
                          new UnknownOperationError({
                            op: id,
                            kind: 'core',
                            detail: `unknown core operator "${id}"`,
                          }),
                        )
                      }
                      if (coreAllow !== undefined && !coreAllow.has(id)) {
                        return Effect.fail(
                          new UnknownOperationError({
                            op: id,
                            kind: 'core',
                            detail: `core operator "${id}" is not permitted by allowlist`,
                          }),
                        )
                      }
                      return Effect.succeed(coreOps[id])
                    },
                    Foreign: ({ id, version }) =>
                      resolveForeign(id, version).pipe(Effect.map(found => found.descriptor)),
                  }),
                  Match.exhaustive,
                )
                yield* checkArity(resolvedOp, args.length)
                const rebuiltArgs = yield* Effect.forEach(args, a => rebuild(a, depth + 1, bound))
                return Node.Call({ op: resolvedOp, args: rebuiltArgs })
              }),
            If: ({ cond, then: t, otherwise }) =>
              Effect.all([
                rebuild(cond, depth + 1, bound),
                rebuild(t, depth + 1, bound),
                rebuild(otherwise, depth + 1, bound),
              ]).pipe(Effect.map(([c, th, el]) => Node.If({ cond: c, then: th, otherwise: el }))),
            Match: ({ on, cases, otherwise }) =>
              Effect.gen(function* () {
                const rebuiltOn = yield* rebuild(on, depth + 1, bound)
                const rebuiltCases = yield* Effect.forEach(cases, ([label, branch]) =>
                  Effect.gen(function* () {
                    yield* budget.string(label)
                    return [label, yield* rebuild(branch, depth + 1, bound)] as const
                  }),
                )
                yield* checkCaseLabels(
                  rebuiltOn,
                  rebuiltCases.map(([label]) => label),
                )
                const rebuiltOtherwise =
                  otherwise === undefined
                    ? Option.none()
                    : Option.some(yield* rebuild(otherwise, depth + 1, bound))
                return Node.Match({
                  on: rebuiltOn,
                  cases: rebuiltCases,
                  otherwise: rebuiltOtherwise,
                })
              }),
            Rows: rows =>
              Effect.gen(function* () {
                if (rows.set.length > 0 && rows.fold !== 'patch') {
                  return yield* Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'schema',
                      path: 'Rows.set',
                      detail: `Rows.set is only valid for fold "patch", got "${rows.fold}"`,
                    }),
                  )
                }
                if (
                  rows.value === undefined &&
                  (rows.fold === 'sum' ||
                    rows.fold === 'min' ||
                    rows.fold === 'max' ||
                    rows.fold === 'reduce')
                ) {
                  return yield* Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'schema',
                      path: 'Rows.value',
                      detail: `Rows with fold "${rows.fold}" requires a value expression`,
                    }),
                  )
                }
                let elementAst: Option.Option<SchemaAST.AST> = Option.none()
                const rebuiltOver: Node.RowsOver = yield* Match.value(rows.over).pipe(
                  Match.tags({
                    List: ({ list }) =>
                      rebuild(list, depth + 1, bound).pipe(
                        Effect.flatMap(rebuiltList => {
                          if (Node.$is('Lit')(rebuiltList) && !Array.isArray(rebuiltList.value)) {
                            return Effect.fail(
                              new ArtifactDecodeError({
                                phase: 'type',
                                path: 'Rows.over.list',
                                detail: 'Rows List source literal must be an array',
                              }),
                            )
                          }
                          if (Node.$is('Path')(rebuiltList) && Option.isSome(rebuiltList.ast)) {
                            const elem = arrayElementAst(rebuiltList.ast.value)
                            if (Option.isNone(elem)) {
                              return Effect.fail(
                                new ArtifactDecodeError({
                                  phase: 'type',
                                  path: formatPath(rebuiltList.segments),
                                  detail: `Rows List source "${formatPath(rebuiltList.segments)}" is not an array Schema`,
                                }),
                              )
                            }
                            elementAst = elem
                          }
                          return Effect.succeed(Node.RowsOver.List({ list: rebuiltList }))
                        }),
                      ),
                    Related: ({ of, relation, cardinality }) =>
                      Effect.gen(function* () {
                        yield* budget.string(relation)
                        return Node.RowsOver.Related({
                          of: yield* rebuild(of, depth + 1, bound),
                          relation,
                          ...(cardinality === undefined ? {} : { cardinality }),
                        })
                      }),
                  }),
                  Match.exhaustive,
                )

                let foreignOp: Node.ForeignOp | undefined = undefined
                if (rows.op !== undefined) {
                  if (rows.fold !== 'reduce') {
                    return yield* Effect.fail(
                      new ArtifactDecodeError({
                        phase: 'schema',
                        path: 'Rows.op',
                        detail: `Rows.op is only valid for fold "reduce", got "${rows.fold}"`,
                      }),
                    )
                  }
                  foreignOp = (yield* resolveForeign(rows.op.id, rows.op.version)).descriptor
                  actualOps.add(
                    opRefKey({ _tag: 'Foreign', id: rows.op.id, version: rows.op.version }),
                  )
                } else if (rows.fold === 'reduce') {
                  return yield* Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'schema',
                      path: 'Rows.op',
                      detail: 'Rows with fold "reduce" requires an op reference',
                    }),
                  )
                }

                const binder = Node.binder()
                const innerBound = [...bound, { binder, element: elementAst }]

                const where =
                  rows.where === undefined
                    ? Option.none()
                    : Option.some(yield* rebuild(rows.where, depth + 1, innerBound))
                const value =
                  rows.value === undefined
                    ? Option.none()
                    : Option.some(yield* rebuild(rows.value, depth + 1, innerBound))
                const set = yield* Effect.forEach(rows.set, ([field, v]) =>
                  budget.string(field).pipe(
                    Effect.andThen(rebuild(v, depth + 1, innerBound)),
                    Effect.map(rv => [field, rv] as const),
                  ),
                )

                return Node.Rows({
                  fold: folds[rows.fold],
                  over: rebuiltOver,
                  where,
                  value,
                  set,
                  ...(foreignOp === undefined ? {} : { op: foreignOp }),
                  binder,
                })
              }),
          }),
          Match.exhaustive,
        )
      })

    const decodedNode = yield* rebuild(artifact.node, 0, [])
    const declaredOps = new Set(artifact.requiredOps.map(opRefKey))
    if (declaredOps.size !== actualOps.size || [...actualOps].some(k => !declaredOps.has(k))) {
      return yield* Effect.fail(
        new ArtifactDecodeError({
          phase: 'schema',
          path: '$.requiredOps',
          detail: 'artifact.requiredOps does not match the operators invoked in artifact.node',
        }),
      )
    }
    const inferredKind = inferNodeKind(decodedNode)
    if (!kindCompatible(inferredKind, options.result.ast)) {
      return yield* Effect.fail(
        new ArtifactDecodeError({
          phase: 'type',
          path: '$',
          detail: `decoded expression has kind "${inferredKind}", which is incompatible with expected result Schema (${kindOfAst(options.result.ast)})`,
        }),
      )
    }

    return wrap<Env, A>(decodedNode)
  })

/**
 * Decode and validate a wire artifact into a typed `Expr<EnvOf<Shape>, R['Type']>`
 * over a multi-slice environment `{ slice: Schema }`.
 */
export const decodeExpr = <
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
>(
  raw: unknown,
  options: DecodeEnvOptions<Shape, R>,
): Effect.Effect<Expr<EnvOf<Shape>, R['Type']>, ArtifactError> => {
  const rootSchema = Schema.Struct(options.env)
  return decodeAgainstRoot<EnvOf<Shape>, R['Type']>(
    raw,
    rootSchema.ast,
    segments => {
      const slice = segments[0]!
      if (!Object.hasOwn(options.env, slice)) return Option.none()
      const sliceSchema = options.env[slice]!
      return resolveAstSegments(sliceSchema.ast, segments.slice(1))
    },
    options,
  )
}

/**
 * Decode and validate a wire artifact into a typed `Expr<S['Type'], R['Type']>`
 * over a single `Schema`.
 */
export const decodeForSchema = <S extends Schema.Top, R extends Schema.Top>(
  raw: unknown,
  options: DecodeSchemaOptions<S, R>,
): Effect.Effect<Expr<S['Type'], R['Type']>, ArtifactError> =>
  decodeAgainstRoot<S['Type'], R['Type']>(
    raw,
    options.schema.ast,
    segments => resolveAstSegments(options.schema.ast, segments),
    options,
  )
