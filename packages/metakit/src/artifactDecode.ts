/** Decoding and validation of wire artifacts (node tables) into typed `Expr`s. */
import { Effect, Match, Option, Schema, SchemaAST } from 'effect'
import {
  caseNarrowings,
  checkCalls,
  checkForms,
  chooseRead,
  codecVersionError,
  narrowedRead,
  narrowingProjector,
  type Narrowing,
} from './artifactClaims.js'
import {
  boundStrings,
  callsProblem,
  freeDistances,
  measureTable,
  tableProblem,
} from './artifactEntry.js'
import { coreOps, isCoreOpId } from './build.js'
import * as Node from './node.js'
import type { Top as OperationTop } from './operation.js'
import { wrap } from './ops/core.js'
import { folds } from './ops/folds.js'
import { format as formatPath, readerAst, type EnvOf, type Expr } from './path.js'
import type {
  DecodeBaseOptions,
  DecodeEnvOptions,
  DecodeSchemaOptions,
} from './artifactDecodeOptions.js'
import {
  ArtifactClaimError,
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  PortableArtifact,
  UnknownOperationError,
  type ArtifactEntry,
  type ArtifactError,
} from './artifactSchema.js'
import { emptyRegistry } from './artifactRegistry.js'
import {
  boundJson,
  checkArity,
  checkCaseLabels,
  copyLiteral,
  resolveLimits,
} from './artifactWire.js'
import {
  arrayElementAst,
  inferNodeKind,
  kindCompatible,
  kindOfAst,
  resolveRawSegments,
} from './artifactKinds.js'
import { fitsResult, listAstOf } from './artifactResult.js'
import { readOf } from './pathSchema.js'
import { attachFieldHold } from './writeHolds.js'
import {
  collectKeyedConstructors,
  hydrateHoldPlan,
  type KeyedConstructor,
} from './writeHoldsCodec.js'
import { compileHoldPlan } from './writeHoldsOf.js'

const toSet = <T>(
  input: ReadonlySet<T> | ReadonlyArray<T> | undefined,
): ReadonlySet<T> | undefined =>
  input === undefined ? undefined : input instanceof Set ? input : new Set(input)

const schemaError = (path: string, detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path, detail })

const decodeWire = Schema.decodeUnknownEffect(PortableArtifact)

// `boundJson`, `measureTable` and `boundStrings` have bounded the literal already.
const unbounded = { node: () => Effect.void, string: () => Effect.void }

interface Fold {
  readonly binder: Node.Binder
  readonly element: Option.Option<SchemaAST.AST>
}

/** Around a node: the folds (innermost last), each one's binder and element Schema, and the cases that narrow a union. */
interface Scope {
  readonly bound: ReadonlyArray<Fold>
  readonly narrowed: ReadonlyArray<Narrowing>
}

const decodeAgainstRoot = <Env, A>(
  raw: unknown,
  rootAst: SchemaAST.AST,
  resolveRootSegment: (segments: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>,
  options: DecodeBaseOptions<Schema.Top>,
): Effect.Effect<Expr<Env, A>, ArtifactError> =>
  Effect.gen(function* () {
    let checkVersion = false
    try {
      checkVersion =
        typeof raw === 'object' &&
        raw !== null &&
        'codecVersion' in raw &&
        raw.codecVersion !== CODEC_VERSION
    } catch {
      checkVersion = true
    }
    if (checkVersion) {
      const versionErr = codecVersionError(raw)
      if (versionErr !== undefined) return yield* versionErr
    }
    const limits = resolveLimits(options.limits)
    // An entry's fields sit three levels in (`$.nodes[i].value`): a literal's own nesting counts from there.
    // Floor at 80 so format keys and SHA-256 digests pass when a caller configures a tiny string limit;
    // `boundStrings` enforces the exact limit on user strings below.
    yield* boundJson(raw, { ...limits, maxStringLength: Math.max(limits.maxStringLength, 80) }, -3)
    const { nodes } = yield* decodeWire(raw, { onExcessProperty: 'error' }).pipe(
      Effect.mapError(err => schemaError('$', String(err))),
    )
    if (nodes.length === 0)
      return yield* schemaError('$.nodes', 'an artifact holds at least one node')
    yield* boundStrings(nodes, limits.maxStringLength)
    const root = nodes.length - 1
    const problem = tableProblem(nodes, [root])
    if (problem !== undefined) return yield* schemaError('$.nodes', problem)
    for (const [index, entry] of nodes.entries()) {
      const wrong = callsProblem(entry)
      if (wrong !== undefined) return yield* schemaError(`$.nodes[${index}]`, wrong)
    }
    yield* measureTable(nodes, limits)

    const reg = options.registry ?? emptyRegistry
    const coreAllow = toSet(options.allowlist?.core)
    const foreignAllow =
      options.allowlist === undefined
        ? undefined
        : (toSet(options.allowlist.foreign) ?? new Set<string>())

    const resolveForeign = (
      id: string,
      version: number,
      calls: string | null | undefined,
    ): Effect.Effect<OperationTop, UnknownOperationError> => {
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
      return Option.match(reg.resolve(id, version, calls), {
        onNone: () =>
          Effect.fail(
            new UnknownOperationError({
              op: key,
              kind: 'foreign',
              detail: reg.operations.has(key)
                ? `no registered instantiation of ${key} has the signature ${String(calls ?? null)} the call holds`
                : `foreign operation ${key} is not registered`,
            }),
          ),
        onSome: Effect.succeed,
      })
    }

    const resolveCore = (id: string): Effect.Effect<Node.AnyOp, UnknownOperationError> => {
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
    }

    // A carried fact the receiver does not share refuses the artifact, after every
    // check of its shape, so an artifact the encoder could not have written is refused for that.
    const refusedClaims: Array<ArtifactClaimError> = []
    const claimLater = <A>(error: ArtifactClaimError, standIn: A) =>
      Effect.sync(() => {
        refusedClaims.push(error)
        return standIn
      })

    // The receiver's Schema at each path written with none, which the result check reads.
    const receiverReads = new WeakMap<Node.PathNode, Option.Option<SchemaAST.AST>>()
    const receiverRead = (path: Node.PathNode) => receiverReads.get(path) ?? Option.none()

    // An entry is one node per set of Match cases around it (a case may narrow a read inside it)
    // and, where it is open, per set of folds it reads.
    const free = freeDistances(nodes)
    const narrowingKey = narrowingProjector(nodes)
    const binderIds = new Map<Node.Binder, number>()
    const memo = new Map<string, Node.Node>()
    const maxVisits = Math.max(nodes.length * 16, 256)
    let visits = 0
    const memoKey = (index: number, { bound, narrowed }: Scope) =>
      [
        index,
        narrowingKey(index, narrowed),
        ...free[index]!.map(distance => {
          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) return -1
          let id = binderIds.get(fold.binder)
          if (id === undefined) binderIds.set(fold.binder, (id = binderIds.size))
          return id
        }),
      ].join(',')

    const rebuild = (index: number, scope: Scope): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.suspend(() => {
        if (++visits > maxVisits) {
          return Effect.fail(
            new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),
          )
        }
        const key = memoKey(index, scope)
        const known = memo.get(key)
        if (known !== undefined) return Effect.succeed(known)
        return Effect.tap(rebuildEntry(nodes[index]!, scope), node =>
          Effect.sync(() => memo.set(key, node)),
        )
      })

    let cachedKeyedConstructors: Map<string, KeyedConstructor> | undefined
    const getKeyedConstructors = (): ReadonlyMap<string, KeyedConstructor> => {
      if (cachedKeyedConstructors === undefined) {
        cachedKeyedConstructors = new Map()
        for (const ast of [rootAst, options.result.ast]) {
          const compiled = compileHoldPlan(ast, [])
          if (Option.isSome(compiled)) {
            collectKeyedConstructors(compiled.value.plan, cachedKeyedConstructors)
          }
        }
      }
      return cachedKeyedConstructors
    }

    const restoreRecMakeSpec = (
      specArg: Node.Node,
    ): Effect.Effect<Node.Node, ArtifactDecodeError> => {
      if (!Node.$is('Lit')(specArg) || !Array.isArray(specArg.value)) {
        return Effect.succeed(specArg)
      }
      let changed = false
      const rebuilt: Array<unknown> = []
      for (const entry of specArg.value) {
        if (
          Array.isArray(entry) &&
          entry.length === 4 &&
          typeof entry[0] === 'string' &&
          typeof entry[1] === 'boolean' &&
          typeof entry[2] === 'boolean'
        ) {
          const hydrated = hydrateHoldPlan(entry[3], getKeyedConstructors())
          if (Option.isNone(hydrated)) {
            return Effect.fail(
              schemaError(
                'Call.args[0]',
                `rec.make field "${entry[0]}" carries an unknown or unresolvable hold descriptor`,
              ),
            )
          }
          rebuilt.push(attachFieldHold(entry[0], entry[1], entry[2], hydrated))
          changed = true
        } else {
          rebuilt.push(entry)
        }
      }
      return Effect.succeed(changed ? Node.Lit({ value: rebuilt }) : specArg)
    }

    const rebuildEntry = (
      entry: ArtifactEntry,
      scope: Scope,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Match.valueTags(entry, {
        // Copied with own properties, so a key such as `__proto__` stays a key.
        Lit: ({ value }) =>
          copyLiteral(value, 0, unbounded).pipe(
            Effect.catchTag('UnsupportedNodeError', err =>
              Effect.fail(schemaError('Lit', err.detail)),
            ),
            Effect.map(literal => Node.Lit({ value: literal })),
          ),
        // The read the case around it narrows the path to, or the whole one: whichever the artifact carries.
        Path: ({ segments, bound: distance, read, forms: carried }) =>
          Effect.gen(function* () {
            const { binder, wide, raw } = yield* resolvePath(segments, distance, scope.bound)
            const formed = yield* formsOf(segments, carried)
            // How the path reads each position is checked against the receiver's Schema there, so a
            // claimed storage cannot open an Option the Schema does not declare; a path written with
            // no Schema reads every position as storage.
            yield* checkForms(
              formed,
              segments.length + 1,
              position => {
                if (read === null) return []
                const prefix = segments.slice(0, position)
                return [
                  narrowedRead(scope.narrowed, binder, prefix),
                  declaredAt(prefix, distance, scope.bound),
                ]
              },
              formatPath(segments),
            ).pipe(Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)))
            const parts = {
              ...(binder === undefined ? {} : { bound: binder }),
              ...(formed === undefined ? {} : { forms: formed }),
            }
            // A path written with no Schema (`read: null`) is refused when the receiver resolves a
            // Schema unless `allowUntypedReads` is set; when permitted, it reads no Schema here either.
            if (read === null) {
              if (Option.isSome(wide) && options.allowUntypedReads !== true) {
                return yield* claimLater(
                  new ArtifactClaimError({
                    fact: 'read',
                    at: formatPath(segments),
                    detail: `path "${formatPath(segments)}" carries a null read interface where the receiver resolves a Schema`,
                  }),
                  Node.Path({ segments: [...segments], ast: Option.none(), ...parts }),
                )
              }
              const path = Node.Path({ segments: [...segments], ast: Option.none(), ...parts })
              receiverReads.set(path, wide)
              return path
            }
            const narrowed = narrowedRead(scope.narrowed, binder, segments)
            const ast = yield* chooseRead(
              read,
              Option.isSome(narrowed) ? [narrowed, wide] : [wide],
              formatPath(segments),
            ).pipe(Effect.catchTag('ArtifactClaimError', error => claimLater(error, wide)))
            const set = Option.isSome(raw) ? readOf(raw.value).set : undefined
            return Node.Path({
              segments: [...segments],
              ast,
              ...parts,
              ...(set === undefined ? {} : { set }),
            })
          }),
        Call: ({ op, args, calls }) =>
          Effect.gen(function* () {
            const resolvedOp: Node.AnyOp = yield* Match.valueTags(op, {
              Core: ({ id }) => resolveCore(id),
              Foreign: ({ id, version }) =>
                Effect.flatMap(resolveForeign(id, version, calls), found =>
                  checkCalls(calls, found.descriptor).pipe(
                    Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)),
                    Effect.as(found.descriptor),
                  ),
                ),
            })
            const rebuiltArgs = yield* Effect.forEach(args, arg => rebuild(arg, scope))
            yield* checkArity(resolvedOp, rebuiltArgs)
            if (
              !Node.isForeign(resolvedOp) &&
              resolvedOp.id === 'rec.make' &&
              rebuiltArgs.length > 0
            ) {
              const restoredSpec = yield* restoreRecMakeSpec(rebuiltArgs[0]!)
              if (restoredSpec !== rebuiltArgs[0]) {
                return Node.Call({ op: resolvedOp, args: [restoredSpec, ...rebuiltArgs.slice(1)] })
              }
            }
            return Node.Call({ op: resolvedOp, args: rebuiltArgs })
          }),
        If: ({ cond, then: t, otherwise }) =>
          Effect.map(
            Effect.all([rebuild(cond, scope), rebuild(t, scope), rebuild(otherwise, scope)]),
            ([c, th, el]) => Node.If({ cond: c, then: th, otherwise: el }),
          ),
        Match: ({ on, cases, otherwise }) =>
          Effect.gen(function* () {
            const rebuiltOn = yield* rebuild(on, scope)
            const narrowings = yield* narrowingsOf(nodes[on]!, scope)
            const rebuiltCases = yield* Effect.forEach(cases, ([label, arm]) => {
              const narrowing = narrowings.get(label)
              const inCase =
                narrowing === undefined
                  ? scope
                  : { bound: scope.bound, narrowed: [...scope.narrowed, narrowing] }
              return Effect.map(rebuild(arm, inCase), node => [label, node] as const)
            })
            yield* checkCaseLabels(
              rebuiltOn,
              rebuiltCases.map(([label]) => label),
            )
            return Node.Match({
              on: rebuiltOn,
              cases: rebuiltCases,
              otherwise:
                otherwise === undefined
                  ? Option.none()
                  : Option.some(yield* rebuild(otherwise, scope)),
            })
          }),
        Rows: rows => rebuildRows(rows, scope),
      })

    /** What a `Match` on `on` narrows each case to, where `on` reads a union's tag. */
    const narrowingsOf = (
      on: ArtifactEntry,
      scope: Scope,
    ): Effect.Effect<ReadonlyMap<string, Narrowing>, ArtifactDecodeError> => {
      if (on._tag !== 'Path' || on.segments.length === 0) return Effect.succeed(new Map())
      const prefix = on.segments.slice(0, -1)
      return Effect.map(resolvePath(prefix, on.bound, scope.bound), ({ binder, wide }) => {
        const narrowed = narrowedRead(scope.narrowed, binder, prefix)
        return caseNarrowings(binder, on.segments, Option.isSome(narrowed) ? narrowed : wide)
      })
    }

    /**
     * The forms a path entry carries (`Node.PathNode.forms`), one per position.
     * They are part of what the path means, and so of its hash: a receiver
     * reads the path as it was written.
     */
    const formsOf = (
      segments: ReadonlyArray<string>,
      carried: ReadonlyArray<Node.HeldRead> | undefined,
    ): Effect.Effect<ReadonlyArray<Node.HeldRead> | undefined, ArtifactError> =>
      carried === undefined || carried.length === segments.length + 1
        ? Effect.succeed(carried === undefined ? undefined : [...carried])
        : schemaError(
            'Path.forms',
            `path "${formatPath(segments)}" carries ${carried.length} forms for ${segments.length + 1} positions`,
          )

    /** The Schema, as declared, that `segments` reads from the root or from the fold `distance` out; none where unknown. */
    const declaredAt = (
      segments: ReadonlyArray<string>,
      distance: number | undefined,
      bound: ReadonlyArray<Fold>,
    ): Option.Option<SchemaAST.AST> => {
      if (distance !== undefined) {
        const fold = bound[bound.length - 1 - distance]
        return fold === undefined
          ? Option.none()
          : Option.flatMap(fold.element, element => resolveRawSegments(element, segments))
      }
      return segments.length === 0 ? Option.some(rootAst) : resolveRootSegment(segments)
    }

    /**
     * The fold `segments` reads from (none: the root) and its Schema there, before any case
     * narrows it: as a path built from it reads it (`wide`), and as declared (`raw`).
     */
    const resolvePath = (
      segments: ReadonlyArray<string>,
      distance: number | undefined,
      bound: ReadonlyArray<Fold>,
    ): Effect.Effect<
      {
        readonly binder: Node.Binder | undefined
        readonly wide: Option.Option<SchemaAST.AST>
        readonly raw: Option.Option<SchemaAST.AST>
      },
      ArtifactDecodeError
    > =>
      Effect.gen(function* () {
        const found = (binder: Node.Binder | undefined, raw: Option.Option<SchemaAST.AST>) => ({
          binder,
          wide: Option.map(raw, readerAst),
          raw,
        })
        if (distance !== undefined) {
          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) {
            return yield* new ArtifactDecodeError({
              phase: 'scope',
              path: formatPath(segments),
              detail: `path "${formatPath(segments)}" reads the element of the fold ${distance} out, past the ${bound.length} it is inside`,
            })
          }
          if (Option.isNone(fold.element)) return found(fold.binder, Option.none())
          const resolved = resolveRawSegments(fold.element.value, segments)
          if (Option.isNone(resolved)) {
            return yield* new ArtifactDecodeError({
              phase: 'scope',
              path: formatPath(segments),
              detail: `path "${formatPath(segments)}" is not a field of the element of the fold ${distance} out`,
            })
          }
          return found(fold.binder, resolved)
        }
        if (segments.length === 0) return found(undefined, Option.some(rootAst))
        const resolved = resolveRootSegment(segments)
        if (Option.isNone(resolved)) {
          return yield* new ArtifactDecodeError({
            phase: 'scope',
            path: formatPath(segments),
            detail: `path "${formatPath(segments)}" does not exist in the target environment Schema`,
          })
        }
        return found(undefined, resolved)
      })

    const rebuildRows = (
      rows: Extract<ArtifactEntry, { readonly _tag: 'Rows' }>,
      scope: Scope,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.gen(function* () {
        if (rows.set.length > 0 && rows.fold !== 'patch') {
          return yield* schemaError(
            'Rows.set',
            `Rows.set is only valid for fold "patch", got "${rows.fold}"`,
          )
        }
        if (
          rows.value === undefined &&
          (rows.fold === 'sum' ||
            rows.fold === 'min' ||
            rows.fold === 'max' ||
            rows.fold === 'countDistinct' ||
            rows.fold === 'reduce')
        ) {
          return yield* schemaError(
            'Rows.value',
            `Rows with fold "${rows.fold}" requires a value expression`,
          )
        }
        let elementAst: Option.Option<SchemaAST.AST> = Option.none()
        const over: Node.RowsOver = yield* Match.valueTags(rows.over, {
          List: ({ list }) =>
            Effect.flatMap(rebuild(list, scope), source => {
              if (Node.$is('Lit')(source) && !Array.isArray(source.value)) {
                return Effect.fail(
                  new ArtifactDecodeError({
                    phase: 'type',
                    path: 'Rows.over.list',
                    detail: 'Rows List source literal must be an array',
                  }),
                )
              }
              const list = listAstOf(source, receiverRead)
              if (Option.isSome(list)) {
                const element = arrayElementAst(list.value)
                if (Option.isNone(element)) {
                  const where = Node.$is('Path')(source)
                    ? formatPath(source.segments)
                    : 'Rows.over.list'
                  return Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'type',
                      path: where,
                      detail: `Rows List source "${where}" is not an array Schema`,
                    }),
                  )
                }
                elementAst = element
              }
              return Effect.succeed(Node.RowsOver.List({ list: source }))
            }),
          Related: ({ of, relation, cardinality }) =>
            Effect.map(rebuild(of, scope), source =>
              Node.RowsOver.Related({
                of: source,
                relation,
                ...(cardinality === undefined ? {} : { cardinality }),
              }),
            ),
        })
        let foreignOp: Node.ForeignOp | undefined = undefined
        if (rows.op !== undefined) {
          if (rows.fold !== 'reduce') {
            return yield* schemaError(
              'Rows.op',
              `Rows.op is only valid for fold "reduce", got "${rows.fold}"`,
            )
          }
          foreignOp = (yield* resolveForeign(rows.op.id, rows.op.version, rows.calls)).descriptor
          yield* checkCalls(rows.calls, foreignOp).pipe(
            Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)),
          )
        } else if (rows.fold === 'reduce') {
          return yield* schemaError('Rows.op', 'Rows with fold "reduce" requires an op reference')
        }
        const binder = Node.binder()
        const inner: Scope = {
          bound: [...scope.bound, { binder, element: elementAst }],
          narrowed: scope.narrowed,
        }
        const where =
          rows.where === undefined ? Option.none() : Option.some(yield* rebuild(rows.where, inner))
        const value =
          rows.value === undefined ? Option.none() : Option.some(yield* rebuild(rows.value, inner))
        const set = yield* Effect.forEach(rows.set, ([field, index]) =>
          Effect.map(rebuild(index, inner), node => [field, node] as const),
        )
        return Node.Rows({
          fold: folds[rows.fold],
          over,
          where,
          value,
          set,
          ...(foreignOp === undefined ? {} : { op: foreignOp }),
          binder,
        })
      })

    const decodedNode = yield* rebuild(root, { bound: [], narrowed: [] })
    const inferredKind = inferNodeKind(decodedNode)
    if (!kindCompatible(inferredKind, options.result.ast)) {
      return yield* new ArtifactDecodeError({
        phase: 'type',
        path: '$',
        detail: `decoded expression has kind "${inferredKind}", which is incompatible with expected result Schema (${kindOfAst(options.result.ast)})`,
      })
    }
    const claim = refusedClaims[0]
    if (claim !== undefined) return yield* claim
    // Nothing checks the value when the expression is evaluated, so the decoder proves it.
    if (!fitsResult(decodedNode, options.result.ast, receiverRead)) {
      return yield* new ArtifactDecodeError({
        phase: 'type',
        path: '$',
        detail:
          'the decoded expression is not proven to give only values of the expected result Schema: a literal outside it, or a term whose values the Schema does not admit by its kind, checks and fields',
      })
    }
    return wrap<Env, A>(decodedNode)
  })

/**
 * Decode and validate a wire artifact into a typed `Expr<EnvOf<Shape>, R['Type']>`
 * over a multi-slice environment `{ slice: Schema }`. Each interface and
 * `calls` the artifact carries is checked against `env` and the registry:
 * one that is not the receiver's fails with `ArtifactClaimError`. A path
 * written with `read: null` is refused when `env` resolves a Schema there
 * unless `allowUntypedReads: true` is passed. The expression must be proven to give only values of
 * `result` (a literal is checked against it): one that is not fails with
 * `ArtifactDecodeError`, phase `type`.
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
      return resolveRawSegments(sliceSchema.ast, segments.slice(1))
    },
    options,
  )
}

/**
 * Decode and validate a wire artifact into a typed `Expr<S['Type'], R['Type']>`
 * over a single `Schema`, with the checks `decodeExpr` makes.
 */
export const decodeForSchema = <S extends Schema.Top, R extends Schema.Top>(
  raw: unknown,
  options: DecodeSchemaOptions<S, R>,
): Effect.Effect<Expr<S['Type'], R['Type']>, ArtifactError> =>
  decodeAgainstRoot<S['Type'], R['Type']>(
    raw,
    options.schema.ast,
    segments => resolveRawSegments(options.schema.ast, segments),
    options,
  )
