/**
 * SQL kept in an `EvidenceStore`: each statement is lowered to a statically
 * typed, instance-free `SqlTemplate` keyed by the definition's executable hash,
 * `Target.identity` (`metakit/target@1`), dialect, and static options (never
 * `input`, `whereId.value`, or `env` values), stored in the unified
 * `KeptOutput` envelope (`resolveKept`), and bound at call time via `bindSlots`.
 */
import { nodeOf } from './term.js'
import { Effect, Option, Result, Schema } from 'effect'
import { fingerprint } from './artifactCanonical.js'
import { evidenceKey, type EvidenceKey, type EvidenceKeyInput } from './artifactEvidence.js'
import type { EncodeError } from './artifactSchema.js'
import { targetIdentity } from './artifactTarget.js'
import {
  EvidenceMismatchError,
  EvidenceStore,
  resolveKept,
  type OutputDigest,
  type StoreTrust,
} from './evidenceStore.js'
import type * as Expr from './expr.js'
import { fieldOf } from './fieldSelector.js'
import { canonical, type Digest, type Hashable, Unhashable } from './hash.js'
import { genericOf } from './operationDefine.js'
import { identityTable, type Identified } from './operationImplementations.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as Pipeline from './passes/pipeline.js'
import * as Target from './passes/target.js'
import * as Path from './path.js'
import { isTypedRelation, relationFingerprint } from './relationHash.js'
import { schemaFingerprint } from './schemaInterface.js'
import { toCheck, type SqlOptions } from './sql.js'
import { defaultRowPrefix, type SqlDialect } from './sqlLowering.js'
import { sqlTarget } from './sqlTextPipeline.js'
import {
  namingTransition,
  stepAdmits,
  suppliedOf,
  type SuppliedOptionsArgs,
} from './sqlStatements.js'
import {
  bindSlots,
  collectEnvSlotPaths,
  lowerExprTemplate,
  SqlTemplateSchema,
  type SqlTemplate,
} from './sqlTemplate.js'
import { parameterRefusal, type ParameterOptions } from './sqlBinding.js'
import { snapshotRelations } from './sqlRender.js'
import type { RelationTables, SqlFragment } from './sqlText.js'
import type { Refused, Transition } from './transition.js'
import { transitionHashes } from './transitionHash.js'
import { ownTransition } from './transitionMade.js'

type SqlTargetLike = Target.Target<
  string,
  {
    readonly lowerExpr: (typeof sqlTarget)['capabilities']['lowerExpr']
    readonly lowerStep: (typeof sqlTarget)['capabilities']['lowerStep']
    readonly lowerStepTemplate: (typeof sqlTarget)['capabilities']['lowerStepTemplate']
    readonly checkSchema: (typeof sqlTarget)['capabilities']['checkSchema']
  },
  {
    readonly text: (typeof sqlTarget)['endings']['text']
  }
>

/** Who compiles: a stored statement is served only to the same compiler target identity. */
interface SqlCompiler {
  readonly id: string
  readonly target: SqlTargetLike
}

/** The package's SQL compiler target. */
export const sqlCompiler: SqlCompiler = {
  id: '@doeixd/metakit/sql',
  target: sqlTarget,
}

type Statement = 'check' | 'where' | 'value' | 'update'

const capabilityOf = (statement: Statement): 'checkSchema' | 'lowerExpr' | 'lowerStepTemplate' => {
  switch (statement) {
    case 'check':
      return 'checkSchema'
    case 'where':
    case 'value':
      return 'lowerExpr'
    case 'update':
      return 'lowerStepTemplate'
  }
}

/**
 * Who compiles `statement`: `compiler.id` and the structured `metakit/target@1`
 * digest covering the resolved front, capability passes, and `text` ending.
 */
export const readerOf = (
  compiler: SqlCompiler,
  statement: Statement,
  front: Front.Front = Front.standard,
): { readonly id: string; readonly version: string } => ({
  id: compiler.id,
  version: targetIdentity({
    target: compiler.target,
    capability: capabilityOf(statement),
    ...(statement === 'check' ? {} : { front }),
    ending: 'text',
  }).digest,
})

/** A statement, its store metadata (`key`, `outputHash`), and reuse/verification flags. */
export interface StoredSql<A> {
  readonly sql: A
  readonly key: EvidenceKey
  readonly outputHash: OutputDigest
  readonly reused: boolean
  readonly verified: boolean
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
  /** Trust policy when reading from `EvidenceStore`: `'trust'` (default) or `'verify'` (re-lower and compare). */
  readonly trust?: StoreTrust
}

/** `SqlOptions` without `column`, `implementations` or `rewritePolicy`, which no cache key can hold. */
export type StoredSqlOptions<D extends SqlDialect> = Omit<
  SqlOptions<D>,
  'column' | 'implementations' | 'rewritePolicy'
> &
  StoredOptions

type KeyFailure = Unhashable | EncodeError

const Check = Schema.Struct({ text: Schema.String })

// cast: `SqlTemplateSchema` decodes what a template lowering of dialect `D` wrote.
const templateSchemaOf = <D extends SqlDialect>() =>
  SqlTemplateSchema as unknown as Schema.Codec<SqlTemplate<D>, unknown>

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
    // A lowering serves every instantiation, even one bound through an instantiation.
    const generic = 'descriptor' in op ? genericOf(op.descriptor) : undefined
    pairs.push([generic ?? op, Option.some(identity)])
  }
  return { foreignIdentities: pairs }
}

const dialectOf = <D extends SqlDialect>(dialect: D | undefined): D =>
  // cast: as `Sql`'s own: `D` is inferred from `options.dialect`, and is `postgres` where it is absent.
  (dialect ?? 'postgres') as D

/** `sql`, or its refusal where its database takes fewer parameters: a stored statement is kept whatever the limit. */
const within =
  (dialect: SqlDialect, limit: number | undefined) =>
  <D extends SqlDialect>(
    sql: SqlFragment<D>,
  ): Result.Result<SqlFragment<D>, LowerUnsupportedError> =>
    Option.match(parameterRefusal(dialect, sql.params.length, limit), {
      onNone: () => Result.succeed(sql),
      onSome: Result.fail,
    })

/** Single read-once snapshot of static expression compilation options. */
interface ExprCompileRequest<D extends SqlDialect> {
  readonly dialect: D
  readonly rowPrefix: Path.AnyPath | undefined
  readonly table: string | undefined
  readonly relations: RelationTables | undefined
  readonly front: Front.Front | undefined
  readonly foreign: ForeignLowerings | undefined
  readonly loweringIdentities: StoredOptions['loweringIdentities']
  readonly trust: StoreTrust | undefined
  readonly hasEnv: boolean
}

const exprTemplateKey = <D extends SqlDialect>(
  compiler: SqlCompiler,
  statement: 'where' | 'value',
  expr: Expr.Expr<never, unknown>,
  request: ExprCompileRequest<D>,
): Effect.Effect<EvidenceKey, KeyFailure> =>
  Effect.gen(function* () {
    const { dialect, rowPrefix, table, relations, front, foreign, loweringIdentities, hasEnv } =
      request
    const effectiveRowPrefix = rowPrefix ?? defaultRowPrefix
    const envSlots = hasEnv
      ? collectEnvSlotPaths(nodeOf(expr), Path.segmentsOf(effectiveRowPrefix))
      : null
    const relationKeys = yield* Option.match(Option.fromUndefinedOr(relations), {
      onNone: () => Effect.succeed(null),
      onSome: list =>
        Effect.forEach(list, ([relation, relationTable]) =>
          isTypedRelation(relation)
            ? Effect.map(relationFingerprint(relation), id => [id, relationTable] as const)
            : Effect.succeed([relation.name, relationTable] as const),
        ),
    })
    const key = yield* evidenceKey({
      fingerprint: yield* fingerprint(expr),
      reader: readerOf(compiler, statement, front),
      profile: dialect,
      ...lowerings(foreign, loweringIdentities),
      assumptions: {
        statement,
        options: yield* canonicalOf(
          {
            rowPrefix: Option.getOrNull(
              Option.map(Option.fromUndefinedOr(rowPrefix), Path.segmentsOf),
            ),
            table: table ?? null,
            relations: relationKeys,
            envSlots,
          },
          statement,
        ),
      },
    })
    return Option.getOrThrow(key)
  })

/** The statements of `@doeixd/metakit/sql/stored`, compiled by `compiler`; a test gives another to see it compile again. */
export const storedWith = (compiler: SqlCompiler) => {
  const resolveExpr = <Env, D extends SqlDialect>(
    statement: 'where' | 'value',
    observe: 'truth' | 'value',
    expr: Expr.Expr<Env, unknown>,
    options?: StoredSqlOptions<D>,
  ): Effect.Effect<
    StoredSql<SqlFragment<D>>,
    LowerUnsupportedError | KeyFailure | EvidenceMismatchError,
    EvidenceStore
  > =>
    Effect.gen(function* () {
      const env = options?.env
      const parameterLimit = options?.parameterLimit
      const request: ExprCompileRequest<D> = {
        dialect: dialectOf(options?.dialect),
        rowPrefix: options?.rowPrefix,
        table: options?.table,
        relations: snapshotRelations(options?.relations),
        front: options?.front,
        foreign: options?.foreign,
        loweringIdentities: options?.loweringIdentities,
        trust: options?.trust,
        hasEnv: env !== undefined,
      }
      // cast: `fingerprint` and `collectEnvSlotPaths` inspect `expr.node` independent of `Env`.
      const key = yield* exprTemplateKey(
        compiler,
        statement,
        expr as unknown as Expr.Expr<never, unknown>,
        request,
      )
      const kept = yield* resolveKept({
        key,
        schema: templateSchemaOf<D>(),
        ...(request.trust !== undefined ? { trust: request.trust } : {}),
        compute: Effect.fromResult(
          lowerExprTemplate(nodeOf(expr), {
            dialect: request.dialect,
            observe,
            rowPrefix: request.rowPrefix,
            foreign: request.foreign,
            table: request.table,
            relations: request.relations,
            front: request.front,
            hasEnv: request.hasEnv,
          }),
        ),
      })
      const sql = yield* Effect.fromResult(
        Result.flatMap(bindSlots(kept.value, { env }), within(request.dialect, parameterLimit)),
      )
      return {
        sql,
        key: kept.key,
        outputHash: kept.outputHash,
        reused: kept.reused,
        verified: kept.verified,
      }
    })

  return {
    /**
     * `Sql.toCheck`, kept under the Schema's fingerprint: a Schema whose
     * interface (its fields, kinds and checks) is unchanged is not compiled
     * again.
     */
    toCheck: <S extends Schema.Top>(
      schema: S,
      options?: { readonly dialect?: SqlDialect; readonly trust?: StoreTrust },
    ): Effect.Effect<
      StoredSql<string>,
      LowerUnsupportedError | KeyFailure | EvidenceMismatchError,
      EvidenceStore
    > =>
      Effect.gen(function* () {
        const dialect = options?.dialect ?? 'postgres'
        const trust = options?.trust
        const key = Option.getOrThrow(
          yield* evidenceKey({
            fingerprint: yield* schemaFingerprint(schema),
            reader: readerOf(compiler, 'check'),
            profile: dialect,
            assumptions: { statement: 'check' },
          }),
        )
        const kept = yield* resolveKept({
          key,
          schema: Check,
          ...(trust !== undefined ? { trust } : {}),
          compute: Effect.fromResult(Result.map(toCheck(schema, { dialect }), text => ({ text }))),
        })
        return {
          sql: kept.value.text,
          key: kept.key,
          outputHash: kept.outputHash,
          reused: kept.reused,
          verified: kept.verified,
        }
      }),

    /** `Sql.toWhere`, lowered to an instance-free `SqlTemplate` and bound against `options.env`. */
    toWhere: <Env, D extends SqlDialect = 'postgres'>(
      expr: Expr.Expr<Env, boolean | null>,
      options?: StoredSqlOptions<D>,
    ): Effect.Effect<
      StoredSql<SqlFragment<D>>,
      LowerUnsupportedError | KeyFailure | EvidenceMismatchError,
      EvidenceStore
    > => resolveExpr('where', 'truth', expr, options),

    /** `Sql.toValue`, lowered to an instance-free `SqlTemplate` and bound against `options.env`. */
    toValue: <Env, D extends SqlDialect = 'postgres'>(
      expr: Expr.Expr<Env, unknown>,
      options?: StoredSqlOptions<D>,
    ): Effect.Effect<
      StoredSql<SqlFragment<D>>,
      LowerUnsupportedError | KeyFailure | EvidenceMismatchError,
      EvidenceStore
    > => resolveExpr('value', 'value', expr, options),

    /**
     * `Sql.toUpdate`, lowered to an instance-free `SqlTemplate` keyed by the
     * transition's executable hash (`metakit/transition@8`), `Target.identity`,
     * dialect, table, and `whereId` column name (never `input`, `supplied` or
     * `whereId.value`). `stepAdmits` runs before the store; `bindSlots` binds
     * the admitted input, supplied values and `whereId.value` at call time.
     */
    toUpdate: <
      State,
      Input,
      Emit,
      Supplied,
      InputServices,
      K extends keyof State & string,
      D extends SqlDialect = 'postgres',
    >(
      table: string,
      given: Transition<State, Input, Emit, Supplied, InputServices>,
      input: NoInfer<Input>,
      ...[options]: SuppliedOptionsArgs<
        Supplied,
        {
          readonly dialect?: D
          readonly whereId?: {
            readonly field: Path.Selector<NoInfer<State>, K>
            readonly value: NoInfer<State[K]>
          }
          readonly foreign?: ForeignLowerings
          readonly front?: Front.Front
        } & StoredOptions &
          ParameterOptions
      >
    ): Effect.Effect<
      StoredSql<SqlFragment<D>>,
      LowerUnsupportedError | Refused | KeyFailure | EvidenceMismatchError,
      EvidenceStore
    > => {
      const transition = ownTransition(given)
      const checked = namingTransition(
        transition,
        Result.flatMap(suppliedOf(options), supplied => stepAdmits(transition, input, supplied)),
      )
      if (Result.isFailure(checked)) return Effect.fail(checked.failure)
      const admitted = checked.success
      return Effect.gen(function* () {
        const dialect = dialectOf(options?.dialect)
        const front = options?.front ?? Front.standard
        const parameterLimit = options?.parameterLimit
        const foreign = options?.foreign
        const loweringIdentities = options?.loweringIdentities
        const trust = options?.trust
        const rawWhereId = options?.whereId
        const whereId = Option.map(Option.fromUndefinedOr(rawWhereId), ({ field, value }) => ({
          field: fieldOf(
            Option.map(transition.stateSchema, schema => schema.ast),
            field,
            'SqlStored.toUpdate',
          ),
          value,
        }))
        const whereIdField = Option.map(whereId, ({ field }) => field)
        const { executable } = yield* transitionHashes(transition)
        const key = Option.getOrThrow(
          yield* evidenceKey({
            fingerprint: executable as Digest,
            reader: readerOf(compiler, 'update', front),
            profile: dialect,
            ...lowerings(foreign, loweringIdentities),
            assumptions: {
              statement: 'update-template',
              table,
              hasWhereId: Option.isSome(whereIdField),
              whereIdField: Option.getOrElse(whereIdField, () => ''),
            },
          }),
        )
        const pipeline = Target.capability(compiler.target, 'lowerStepTemplate', front)
        const kept = yield* resolveKept({
          key,
          schema: templateSchemaOf<D>(),
          ...(trust !== undefined ? { trust } : {}),
          compute: Effect.fromResult(
            // cast: `pipeline` lowers `StepTemplateRequest` to `SqlTemplate<D>` for `dialect`.
            Pipeline.runSync(pipeline, {
              table,
              transition,
              whereIdField,
              options: {
                dialect,
                foreign,
                front,
              },
            }) as Result.Result<SqlTemplate<D>, LowerUnsupportedError>,
          ),
        })
        const sql = yield* Effect.fromResult(
          namingTransition(
            transition,
            Result.flatMap(
              bindSlots(kept.value, {
                input: admitted.input,
                supplied: admitted.supplied,
                whereIdValue: Option.match(whereId, {
                  onNone: () => undefined,
                  onSome: ({ value }) => value,
                }),
              }),
              within(dialect, parameterLimit),
            ),
          ),
        )
        return {
          sql,
          key: kept.key,
          outputHash: kept.outputHash,
          reused: kept.reused,
          verified: kept.verified,
        }
      })
    },
  }
}
