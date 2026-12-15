/**
 * SQL kept in an `EvidenceStore`: a statement is keyed by the
 * executable hash of what it is compiled from, the compiler's identity (the
 * package version and the identity of the pipeline that compiles the
 * statement), the dialect and every option that changes its text, so a
 * changed definition, compiler, pass or option is compiled again and never
 * served what was kept for another.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { fingerprint } from './artifactCanonical.js'
import type { EncodeError } from './artifactSchema.js'
import { evidenceKey, type EvidenceKey, type EvidenceKeyInput } from './artifactEvidence.js'
import { EvidenceStore, keep, recall } from './evidenceStore.js'
import type * as Expr from './expr.js'
import { fieldOf } from './fieldSelector.js'
import { PACKAGE_VERSION } from './packageVersion.js'
import { canonical, type Digest, type Hashable, Unhashable } from './hash.js'
import * as Node from './node.js'
import { identityTable, namedBy, type Identified } from './operationImplementations.js'
import type { ForeignLowerings } from './operationSql.js'
import type * as Path from './path.js'
import * as Pipeline from './passes/pipeline.js'
import { schemaFingerprint } from './schemaInterface.js'
import { isTypedRelation, relationFingerprint } from './relationHash.js'
import * as Front from './passes/front.js'
import { sqlCheckPipeline, sqlPipelines } from './sqlPipeline.js'
import { toCheck, toUpdate, toValue, toWhere, type SqlOptions } from './sql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import type { SqlDialect } from './sqlLowering.js'
import { namingTransition, stepAdmits } from './sqlStatements.js'
import type { SqlFragment } from './sqlText.js'
import type { Refused, Transition } from './transition.js'
import { transitionFingerprint } from './transitionHash.js'

/** Who compiles: a stored statement is served only to the same compiler. */
export interface SqlCompiler {
  readonly id: string
  readonly version: string
}

/**
 * The package's SQL compiler. A statement's key also holds the identity of
 * the pipeline that compiles it (`Pipeline.identity`): where a change to a
 * pass could change a statement's text, bump that pass's `version`
 * (`sqlLowerPass` for the lowering, a front pass for the front).
 */
export const sqlCompiler: SqlCompiler = {
  id: '@doeixd/metakit/sql',
  version: PACKAGE_VERSION,
}

type Statement = 'check' | 'where' | 'value' | 'update'

const pipelineOf = (
  statement: Statement,
  front: Front.Front,
): Pipeline.Pipeline<never, unknown, unknown> => {
  switch (statement) {
    case 'check':
      return sqlCheckPipeline
    case 'where':
    case 'value':
      return sqlPipelines(front).expr
    case 'update':
      return sqlPipelines(front).step
  }
}

/**
 * Who compiles `statement`: `compiler` and the identity of the pipeline it
 * runs, which names each pass of `front`.
 */
export const readerOf = (
  compiler: SqlCompiler,
  statement: Statement,
  front: Front.Front = Front.standard,
): { readonly id: string; readonly version: string } => ({
  id: compiler.id,
  version: `${compiler.version}+${Pipeline.identity(pipelineOf(statement, front))}`,
})

/** A statement and whether it was taken from the store instead of compiled. */
export interface StoredSql<A> {
  readonly sql: A
  readonly reused: boolean
}

/** What a stored compile adds to the options of the compile it stands for. */
export interface StoredOptions {
  /**
   * An identity for each lowering in `foreign`, which the key holds: a
   * lowering is a function whose text cannot be hashed, so change its identity
   * when you change what it writes. A lowering with none throws. A generic
   * operation is named by itself, since its one lowering serves every
   * instantiation; an instantiation in its place throws.
   */
  readonly loweringIdentities?: ReadonlyArray<readonly [Identified, string]>
}

/** `SqlOptions` without `column`, `implementations` or `rewritePolicy`, which no cache key can hold. */
export type StoredSqlOptions<D extends SqlDialect> = Omit<
  SqlOptions<D>,
  'column' | 'implementations' | 'rewritePolicy'
> &
  StoredOptions

type KeyFailure = Unhashable | EncodeError

const Param = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean]))),
])
const Fragment = Schema.Struct({ text: Schema.String, params: Schema.Array(Param) })
const Check = Schema.Struct({ text: Schema.String })

const canonicalOf = (value: unknown, what: string): Effect.Effect<string, Unhashable> =>
  // cast: canonical JSON refuses, as `'leaf'`, a value that is not JSON.
  Effect.fromResult(canonical(value as Hashable)).pipe(
    Effect.mapError(
      failure => new Unhashable({ reason: failure.reason, detail: `${what}: ${failure.detail}` }),
    ),
  )

const lowerings = (
  foreign: ForeignLowerings | undefined,
  identities: StoredOptions['loweringIdentities'],
): Pick<EvidenceKeyInput, 'foreignIdentities'> => {
  if (foreign === undefined) return {}
  const named = identityTable(identities ?? [], 'loweringIdentities')
  const pairs: Array<readonly [Identified, Option.Option<string>]> = []
  for (const [key, { op }] of foreign.entries) {
    const identity = named.get(key)
    if (identity === undefined) {
      throw new Error(
        `[metakit/sql/stored] the lowering of "${key}" has no identity in loweringIdentities, so a statement it writes cannot be kept`,
      )
    }
    // Named by id@version alone: a lowering serves every instantiation, even one bound through an instantiation.
    const { id, version } = namedBy(op, 'loweringIdentities').descriptor
    pairs.push([{ descriptor: { id, version } }, Option.some(identity)])
  }
  return { foreignIdentities: pairs }
}

/** The key of a statement compiled from `definition` by `compiler`. */
const keyOf = (
  compiler: SqlCompiler,
  definition: Digest,
  dialect: SqlDialect,
  statement: Statement,
  options: Readonly<Record<string, unknown>>,
  extra: Pick<EvidenceKeyInput, 'foreignIdentities' | 'schemaFingerprint'>,
  front?: Front.Front,
): Effect.Effect<EvidenceKey, Unhashable> =>
  Effect.gen(function* () {
    const key = yield* evidenceKey({
      fingerprint: definition,
      reader: readerOf(compiler, statement, front),
      profile: dialect,
      ...extra,
      assumptions: { statement, options: yield* canonicalOf(options, statement) },
    })
    // Every lowering has an identity (`lowerings` throws otherwise), so a key is always made.
    return Option.getOrThrow(key)
  })

const through = <A, E>(
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
  compile: () => Result.Result<A, E>,
): Effect.Effect<StoredSql<A>, E, EvidenceStore> =>
  Effect.gen(function* () {
    const store = yield* EvidenceStore
    const kept = yield* recall(store, key, schema)
    if (Option.isSome(kept)) return { sql: kept.value, reused: true }
    const sql = yield* Effect.fromResult(compile())
    yield* keep(store, key, schema, sql)
    return { sql, reused: false }
  })

const dialectOf = <D extends SqlDialect>(options?: { readonly dialect?: D }): D =>
  // cast: as `Sql`'s own: `D` is inferred from `options.dialect`, and is `postgres` where it is absent.
  (options?.dialect ?? 'postgres') as D

const fragmentKey = <D extends SqlDialect>(
  compiler: SqlCompiler,
  statement: 'where' | 'value',
  expr: Expr.Expr<never, unknown>,
  options: StoredSqlOptions<D> | undefined,
): Effect.Effect<EvidenceKey, KeyFailure> =>
  Effect.gen(function* () {
    const { rowPrefix, env, table, relations } = options ?? {}
    const relationKeys = yield* Option.match(Option.fromUndefinedOr(relations), {
      onNone: () => Effect.succeed(null),
      onSome: list =>
        Effect.forEach(list, ([relation, relationTable]) =>
          isTypedRelation(relation)
            ? Effect.map(relationFingerprint(relation), id => [id, relationTable] as const)
            : Effect.succeed([relation.name, relationTable] as const),
        ),
    })
    return yield* keyOf(
      compiler,
      yield* fingerprint(expr),
      dialectOf(options),
      statement,
      {
        rowPrefix: rowPrefix?.segments ?? null,
        env: env ?? null,
        table: table ?? null,
        relations: relationKeys,
      },
      lowerings(options?.foreign, options?.loweringIdentities),
      options?.front,
    )
  })

// cast: `Fragment` decodes what a compile of dialect `D` wrote.
const fragmentOf = <D extends SqlDialect>() => Fragment as Schema.Codec<SqlFragment<D>, unknown>

/** The statements of `@doeixd/metakit/sql/stored`, compiled by `compiler`; a test gives another to see it compile again. */
export const storedWith = (compiler: SqlCompiler) => ({
  /**
   * `Sql.toCheck`, kept under the Schema's fingerprint: a Schema whose
   * interface (its fields, kinds and checks) is unchanged is not compiled
   * again.
   */
  toCheck: <S extends Schema.Top>(
    schema: S,
    options?: { readonly dialect?: SqlDialect },
  ): Effect.Effect<StoredSql<string>, LowerUnsupportedError | KeyFailure, EvidenceStore> =>
    Effect.gen(function* () {
      const dialect = options?.dialect ?? 'postgres'
      const key = yield* keyOf(compiler, yield* schemaFingerprint(schema), dialect, 'check', {}, {})
      const kept = yield* through(key, Check, () =>
        Result.map(toCheck(schema, { dialect }), text => ({ text })),
      )
      return { sql: kept.sql.text, reused: kept.reused }
    }),
  /** `Sql.toWhere`, kept under the expression's fingerprint. */
  toWhere: <Env, D extends SqlDialect = 'postgres'>(
    expr: Expr.Expr<Env, boolean | null>,
    options?: StoredSqlOptions<D>,
  ): Effect.Effect<StoredSql<SqlFragment<D>>, LowerUnsupportedError | KeyFailure, EvidenceStore> =>
    Effect.flatMap(fragmentKey(compiler, 'where', expr, options), key =>
      through(key, fragmentOf<D>(), () => toWhere(expr, options)),
    ),
  /** `Sql.toValue`, kept under the expression's fingerprint. */
  toValue: <Env, D extends SqlDialect = 'postgres'>(
    expr: Expr.Expr<Env, unknown>,
    options?: StoredSqlOptions<D>,
  ): Effect.Effect<StoredSql<SqlFragment<D>>, LowerUnsupportedError | KeyFailure, EvidenceStore> =>
    Effect.flatMap(fragmentKey(compiler, 'value', expr, options), key =>
      through(key, fragmentOf<D>(), () => toValue(expr, options)),
    ),
  /**
   * `Sql.toUpdate`, kept under the transition's executable hash and its state
   * Schema's fingerprint (which a write's refusal reads), with `table`, the
   * input and the options. `rewritePolicy` and `implementations` are not
   * taken: a policy over implementations is a judgement no key holds.
   */
  toUpdate: <State, Input, Emit, K extends keyof State & string, D extends SqlDialect = 'postgres'>(
    table: string,
    transition: Transition<State, Input, Emit>,
    input: Input,
    options?: {
      readonly dialect?: D
      readonly whereId?: {
        readonly field: Path.Selector<NoInfer<State>, K>
        readonly value: NoInfer<State[K]>
      }
      readonly foreign?: ForeignLowerings
      readonly front?: Front.Front
    } & StoredOptions,
  ): Effect.Effect<
    StoredSql<SqlFragment<D>>,
    LowerUnsupportedError | Refused | KeyFailure,
    EvidenceStore
  > =>
    Effect.gen(function* () {
      // Before the store: the key holds the input by `canonical`, which leaves out a key holding
      // `undefined`, so a kept statement may have been compiled for an input this one is not.
      yield* Effect.fromResult(namingTransition(transition, stepAdmits(transition, input)))
      const dialect = dialectOf(options)
      const state = yield* Option.match(transition.stateSchema, {
        onNone: () => Effect.succeed(undefined),
        onSome: schemaFingerprint,
      })
      const whereId = Option.match(Option.fromUndefinedOr(options?.whereId), {
        onNone: () => null,
        onSome: ({ field, value }) => ({
          field: fieldOf(
            Option.map(transition.stateSchema, schema => schema.ast),
            field,
            'SqlStored.toUpdate',
          ),
          value: value ?? null,
        }),
      })
      const key = yield* keyOf(
        compiler,
        yield* transitionFingerprint(transition),
        dialect,
        'update',
        { table, input: input ?? null, whereId },
        {
          ...lowerings(options?.foreign, options?.loweringIdentities),
          ...(state === undefined ? {} : { schemaFingerprint: state }),
        },
        options?.front,
      )
      return yield* through(key, fragmentOf<D>(), () => toUpdate(table, transition, input, options))
    }),
})
