/** Decoding and validation of wire artifacts (node tables) into typed `Expr`s. */
import { Effect, Match, Option, Schema, SchemaAST } from 'effect'
import { callsProblem, freeDistances, measureTable, tableProblem } from './artifactEntry.js'
import { coreOps, isCoreOpId } from './build.js'
import * as Node from './node.js'
import type { AnyOperation } from './operation.js'
import { wrap } from './ops/core.js'
import { folds } from './ops/folds.js'
import { format as formatPath, type EnvOf, type Expr } from './path.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  PortableArtifact,
  UnknownOperationError,
  type ArtifactEntry,
  type ArtifactError,
  type ArtifactLimits,
} from './artifactSchema.js'
import { emptyRegistry, type OperationRegistry } from './artifactRegistry.js'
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

const schemaError = (path: string, detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path, detail })

const decodeWire = Schema.decodeUnknownEffect(PortableArtifact)

/** Each string an entry states (a literal's strings and keys, a segment, a label, a relation, a field) within `max`. */
const boundStrings = (
  nodes: ReadonlyArray<ArtifactEntry>,
  max: number,
): Effect.Effect<void, ArtifactLimitError> => {
  const literal = (value: unknown): ReadonlyArray<string> =>
    typeof value === 'string'
      ? [value]
      : Array.isArray(value)
        ? value.flatMap(literal)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, field]) => [key, ...literal(field)])
          : []
  for (const entry of nodes) {
    const strings = Match.valueTags(entry, {
      Lit: ({ value }) => literal(value),
      Path: ({ segments }) => segments,
      Match: ({ cases }) => cases.map(([label]) => label),
      Rows: ({ over, set }) => [
        ...Match.valueTags(over, { List: () => [], Related: ({ relation }) => [relation] }),
        ...set.map(([field]) => field),
      ],
      Call: () => [],
      If: () => [],
    })
    const long = strings.find(text => text.length > max)
    if (long !== undefined) {
      return Effect.fail(
        new ArtifactLimitError({ kind: 'string', limit: max, actual: long.length }),
      )
    }
  }
  return Effect.void
}

// `boundJson`, `measureTable` and `boundStrings` have bounded the literal already.
const unbounded = { node: () => Effect.void, string: () => Effect.void }

interface Fold {
  readonly binder: Node.Binder
  readonly element: Option.Option<SchemaAST.AST>
}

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
      raw.codecVersion !== CODEC_VERSION
    ) {
      return yield* new ArtifactDecodeError({
        phase: 'version',
        path: '$.codecVersion',
        detail: `unsupported codecVersion ${String(raw.codecVersion)}; expected ${CODEC_VERSION}`,
      })
    }
    const limits = resolveLimits(options.limits)
    // An entry's fields sit three levels in (`$.nodes[i].value`): a literal's own nesting counts from there.
    // Strings are bounded entry by entry below, where a field name of the format is not one.
    yield* boundJson(raw, { ...limits, maxStringLength: Infinity }, -3)
    const { nodes } = yield* decodeWire(raw).pipe(
      Effect.mapError(err => schemaError('$', String(err))),
    )
    if (nodes.length === 0)
      return yield* schemaError('$.nodes', 'an artifact holds at least one node')
    const root = nodes.length - 1
    const problem = tableProblem(nodes, [root])
    if (problem !== undefined) return yield* schemaError('$.nodes', problem)
    for (const [index, entry] of nodes.entries()) {
      const wrong = callsProblem(entry)
      if (wrong !== undefined) return yield* schemaError(`$.nodes[${index}]`, wrong)
    }
    yield* measureTable(nodes, limits)
    yield* boundStrings(nodes, limits.maxStringLength)

    const reg = options.registry ?? emptyRegistry
    const coreAllow = toSet(options.allowlist?.core)
    const foreignAllow =
      options.allowlist === undefined
        ? undefined
        : (toSet(options.allowlist.foreign) ?? new Set<string>())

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

    // A closed entry is one node wherever it sits; an open one is one per set of folds it reads.
    const free = freeDistances(nodes)
    const binderIds = new Map<Node.Binder, number>()
    const memo = new Map<string, Node.Node>()
    const memoKey = (index: number, bound: ReadonlyArray<Fold>) =>
      [
        index,
        ...free[index]!.map(distance => {
          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) return -1
          let id = binderIds.get(fold.binder)
          if (id === undefined) binderIds.set(fold.binder, (id = binderIds.size))
          return id
        }),
      ].join(',')

    // `bound` is the folds around the node, innermost last: each one's binder and element Schema.
    const rebuild = (
      index: number,
      bound: ReadonlyArray<Fold>,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.suspend(() => {
        const key = memoKey(index, bound)
        const known = memo.get(key)
        if (known !== undefined) return Effect.succeed(known)
        return Effect.tap(rebuildEntry(nodes[index]!, bound), node =>
          Effect.sync(() => memo.set(key, node)),
        )
      })

    const rebuildEntry = (
      entry: ArtifactEntry,
      bound: ReadonlyArray<Fold>,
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
        Path: ({ segments, bound: distance }) =>
          Effect.gen(function* () {
            if (distance !== undefined) {
              const fold = bound[bound.length - 1 - distance]
              if (fold === undefined) {
                return yield* new ArtifactDecodeError({
                  phase: 'scope',
                  path: formatPath(segments),
                  detail: `path "${formatPath(segments)}" reads the element of the fold ${distance} out, past the ${bound.length} it is inside`,
                })
              }
              const read = { segments: [...segments], bound: fold.binder }
              if (Option.isNone(fold.element)) return Node.Path({ ...read, ast: Option.none() })
              const resolved = resolveAstSegments(fold.element.value, segments)
              if (Option.isNone(resolved)) {
                return yield* new ArtifactDecodeError({
                  phase: 'scope',
                  path: formatPath(segments),
                  detail: `path "${formatPath(segments)}" is not a field of the element of the fold ${distance} out`,
                })
              }
              return Node.Path({ ...read, ast: resolved })
            }
            if (segments.length === 0) return Node.Path({ segments: [], ast: Option.some(rootAst) })
            const resolved = resolveRootSegment(segments)
            if (Option.isNone(resolved)) {
              return yield* new ArtifactDecodeError({
                phase: 'scope',
                path: formatPath(segments),
                detail: `path "${formatPath(segments)}" does not exist in the target environment Schema`,
              })
            }
            return Node.Path({ segments: [...segments], ast: resolved })
          }),
        Call: ({ op, args }) =>
          Effect.gen(function* () {
            const resolvedOp: Node.AnyOp = yield* Match.valueTags(op, {
              Core: ({ id }) => resolveCore(id),
              Foreign: ({ id, version }) =>
                Effect.map(resolveForeign(id, version), found => found.descriptor),
            })
            const rebuiltArgs = yield* Effect.forEach(args, arg => rebuild(arg, bound))
            yield* checkArity(resolvedOp, rebuiltArgs)
            return Node.Call({ op: resolvedOp, args: rebuiltArgs })
          }),
        If: ({ cond, then: t, otherwise }) =>
          Effect.map(
            Effect.all([rebuild(cond, bound), rebuild(t, bound), rebuild(otherwise, bound)]),
            ([c, th, el]) => Node.If({ cond: c, then: th, otherwise: el }),
          ),
        Match: ({ on, cases, otherwise }) =>
          Effect.gen(function* () {
            const rebuiltOn = yield* rebuild(on, bound)
            const rebuiltCases = yield* Effect.forEach(cases, ([label, arm]) =>
              Effect.map(rebuild(arm, bound), node => [label, node] as const),
            )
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
                  : Option.some(yield* rebuild(otherwise, bound)),
            })
          }),
        Rows: rows => rebuildRows(rows, bound),
      })

    const rebuildRows = (
      rows: Extract<ArtifactEntry, { readonly _tag: 'Rows' }>,
      bound: ReadonlyArray<Fold>,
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
            Effect.flatMap(rebuild(list, bound), source => {
              if (Node.$is('Lit')(source) && !Array.isArray(source.value)) {
                return Effect.fail(
                  new ArtifactDecodeError({
                    phase: 'type',
                    path: 'Rows.over.list',
                    detail: 'Rows List source literal must be an array',
                  }),
                )
              }
              if (Node.$is('Path')(source) && Option.isSome(source.ast)) {
                const element = arrayElementAst(source.ast.value)
                if (Option.isNone(element)) {
                  return Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'type',
                      path: formatPath(source.segments),
                      detail: `Rows List source "${formatPath(source.segments)}" is not an array Schema`,
                    }),
                  )
                }
                elementAst = element
              }
              return Effect.succeed(Node.RowsOver.List({ list: source }))
            }),
          Related: ({ of, relation, cardinality }) =>
            Effect.map(rebuild(of, bound), source =>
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
          foreignOp = (yield* resolveForeign(rows.op.id, rows.op.version)).descriptor
        } else if (rows.fold === 'reduce') {
          return yield* schemaError('Rows.op', 'Rows with fold "reduce" requires an op reference')
        }
        const binder = Node.binder()
        const inner = [...bound, { binder, element: elementAst }]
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

    const decodedNode = yield* rebuild(root, [])
    const inferredKind = inferNodeKind(decodedNode)
    if (!kindCompatible(inferredKind, options.result.ast)) {
      return yield* new ArtifactDecodeError({
        phase: 'type',
        path: '$',
        detail: `decoded expression has kind "${inferredKind}", which is incompatible with expected result Schema (${kindOfAst(options.result.ast)})`,
      })
    }
    return wrap<Env, A>(decodedNode)
  })

/**
 * Decode and validate a wire artifact into a typed `Expr<EnvOf<Shape>, R['Type']>`
 * over a multi-slice environment `{ slice: Schema }`. The interfaces and
 * `calls` an artifact carries are hashed, not checked against `env` or the registry.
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
