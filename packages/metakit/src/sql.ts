/**
 * SQL text for Postgres and SQLite (`@doeixd/metakit/sql`): a Schema's rules as a
 * `CHECK`, a boolean expression as a `WHERE` predicate with its parameters,
 * and a transition as a guarded `UPDATE`.
 *
 * Each runs one of the SQL target's pipelines (`sqlTextPipeline.ts`, `sqlTarget`):
 * the lowering itself is `sqlLowering.ts`, which `@doeixd/metakit-drizzle`
 * renders too. A part SQL cannot lower is a `LowerUnsupportedError`
 * (`@doeixd/metakit/pass`).
 */
import { Data, Option, Result } from 'effect'
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import { fieldOf } from './fieldSelector.js'
import type { ReadinessTarget } from './languageReadiness.js'
import type { ForeignLowerings } from './operationSql.js'
import { readerOptions } from './optionReads.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Pipeline from './passes/pipeline.js'
import type * as Path from './path.js'
import type { SqlDialect, SqlPiece as SqlPieceType } from './sqlLowering.js'
import * as Front from './passes/front.js'
import type { SqlOptions } from './sqlPipeline.js'
import { sqlCheckPipeline, sqlPipelines } from './sqlTextPipeline.js'
import {
  askClaims,
  claimsOf,
  exactCheck,
  namingTransition,
  suppliedOf,
  totalUnder,
  updateProblem,
  type ClaimOptions,
  type PartialCheck,
  type SuppliedOptionsArgs,
} from './sqlStatements.js'
import type { ParameterOptions } from './sqlBinding.js'
import { snapshotRelations } from './sqlRender.js'
import { defaultColumn, type ColumnName, type SqlFragment } from './sqlText.js'
import { nodeOf } from './term.js'
import type { Refused, Transition } from './transition.js'
import { ownTransition } from './transitionMade.js'

export {
  lowerNode,
  sqlOps,
  type RelatedAnswer,
  type RelatedFold,
  type Sql,
  type SqlContext,
  type SqlDialect,
  type SqlLowerer,
} from './sqlLowering.js'
export type SqlPiece = SqlPieceType
/** Public tagged-enum helper for external renderers inspecting `lowerNode` output. */
export const SqlPiece = Data.taggedEnum<SqlPiece>()
export { pieces } from './sqlRope.js'
export { amongParameter } from './sqlBinding.js'
export { relatedSubquery } from './sqlRender.js'
export type { ColumnName, RelationTable, RelationTables, SqlFragment, SqlParam } from './sqlText.js'
export type { ClaimOptions, PartialCheck, SuppliedOptionsArgs } from './sqlStatements.js'
export { toKeyedTable, toKeyedUpdate, toKeyWhere, type KeyedSqlTable } from './sqlKeyed.js'
export {
  migrationPreflight,
  migrationPreflightPartial,
  migrationSelect,
  migrationUpdate,
  type SqlMigrationOptions,
} from './sqlMigration.js'
export type { SqlOptions } from './sqlPipeline.js'
export { sqlTarget } from './sqlTextPipeline.js'

/**
 * A SQL target for `Language.readiness` and `Tooling.explain` that also asks
 * of a transition what `toUpdate` asks, through its own lowering, with every
 * path read as a column of its Schema so the answer holds of every input:
 * a transition whose `UPDATE` `toUpdate` refuses is reported at the path
 * `update` with `toUpdate`'s reason. `front`, `lowerings`, `rewritePolicy` and
 * `implementations` are what `toUpdate` would be given.
 */
export const readiness = (
  dialect: SqlDialect,
  options?: { readonly lowerings?: ForeignLowerings; readonly front?: Front.Front } & ClaimOptions,
): ReadinessTarget => {
  const total = totalUnder(readerOptions(options, 'implementations'))
  const front = options?.front ?? Front.standard
  return {
    _tag: 'sql',
    front,
    dialect,
    ...(options?.lowerings === undefined ? {} : { lowerings: options.lowerings }),
    update: transition =>
      Option.map(
        updateProblem(ownTransition(transition), dialect, total, front),
        error => error.message,
      ),
  }
}

/**
 * Every rule of `schema` as a SQL `CHECK (...)` clause, which the database
 * tests every row it stores against. A rule that is unknown of a null fails the
 * row, as the Schema refuses that value; literals are written into the text,
 * since DDL takes no parameters. A check SQL cannot state the same way (a
 * text pattern or length, a lone surrogate, a check inside a union of
 * structs) is a failure naming each one, never a weaker `CHECK`:
 * `toCheckPartial` is the way to accept one.
 *
 * A null column passes a check of its kind (`Schema.Int`, `Schema.Finite`,
 * `Text.schema`); `NOT NULL` is the table's to say. SQLite stores NaN as
 * null, and integer arithmetic is exact there only on an `INTEGER` column,
 * so give a `Schema.Int` field one.
 */
export const toCheck = <S extends Schema.Top>(
  schema: S,
  options?: { readonly dialect?: SqlDialect; readonly column?: ColumnName },
): Result.Result<string, LowerUnsupportedError> =>
  Result.flatMap(toCheckPartial(schema, options), exactCheck)

/**
 * `toCheck`'s clause with the checks SQL cannot state left out, and `omitted`
 * naming each one: a `CHECK` that stores some values the Schema refuses,
 * which you ask for knowing which.
 */
export const toCheckPartial = <S extends Schema.Top>(
  schema: S,
  options?: { readonly dialect?: SqlDialect; readonly column?: ColumnName },
): Result.Result<PartialCheck<string>, LowerUnsupportedError> =>
  Pipeline.runSync(sqlCheckPipeline, {
    schema,
    dialect: options?.dialect ?? 'postgres',
    column: options?.column ?? defaultColumn,
  })

/**
 * A boolean `Expr` as a parameterized SQL `WHERE` predicate. Only true keeps
 * a row. Where an enclosing operator could read refusal as a value, lowering
 * tests for refusal or names the operand in `LowerUnsupportedError`.
 */
export const toWhere = <Env, D extends SqlDialect = 'postgres'>(
  expr: Expr.Expr<Env, boolean | null>,
  options?: SqlOptions<D>,
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => fragment(expr, options, 'truth')

/**
 * An `Expr` as a parameterized SQL value, for a `SELECT` list: null is
 * `NULL`, a boolean stays apart from null, and a refusal is `NULL` or an
 * error the database raises. That `NULL` is an answer only where nothing uses
 * it as a value: an aggregate, an `UPDATE` and an operation that handles null
 * itself would, so there the lowering writes the test of refusal beside the
 * value, and refuses a term it cannot write that test for. Text is bound with
 * each lone surrogate as `U+FFFD`, as evaluation reads it
 * (`docs/semantics.md`, "Text normalization"). A SQL value has one
 * type, so a conditional whose arms are different kinds of value (a number and
 * text) is refused, and SQL keeps no order of rows, so a related `sum` of a
 * value that may hold a fraction, whose total depends on that order, is too.
 */
export const toValue = <Env, D extends SqlDialect = 'postgres'>(
  expr: Expr.Expr<Env, unknown>,
  options?: SqlOptions<D>,
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => fragment(expr, options, 'value')

// cast: the pipeline binds the parameters of `options.dialect`, which is `D` (`postgres` where absent).
const fragment = <Env, D extends SqlDialect>(
  expr: Expr.Expr<Env, unknown>,
  options: SqlOptions<D> | undefined,
  observe: 'truth' | 'value',
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => {
  const asked = askClaims(options)
  if (Result.isFailure(asked)) return Result.fail(asked.failure)
  const {
    dialect,
    rowPrefix,
    column,
    env,
    foreign,
    table,
    relations: given,
    parameterLimit,
    front = Front.standard,
  } = options ?? {}
  const relations = snapshotRelations(given)
  const snapped: SqlOptions<D> = {
    ...(dialect === undefined ? {} : { dialect }),
    ...(rowPrefix === undefined ? {} : { rowPrefix }),
    ...(column === undefined ? {} : { column }),
    ...(env === undefined ? {} : { env }),
    ...(foreign === undefined ? {} : { foreign }),
    ...(table === undefined ? {} : { table }),
    ...(relations === undefined ? {} : { relations }),
    ...(parameterLimit === undefined ? {} : { parameterLimit }),
    front,
    ...claimsOf(asked.success),
  }
  return Pipeline.runSync(sqlPipelines(front).expr, {
    node: nodeOf(expr),
    options: snapped,
    observe,
  }) as Result.Result<SqlFragment<D>, LowerUnsupportedError>
}

/**
 * A `Transition` and one `input` as a guarded, parameterized SQL `UPDATE` of
 * `table`: it writes only the rows the guard holds of and whose step does not
 * refuse, each row being its own step (a refused one is left as it was, as
 * `Transition.run` leaves it; ask `Transition.run` why). `whereId` narrows it
 * to the row whose key field holds a value (`{ field: state => state.id,
 * value }`, a null value the row whose key is null), written as the column
 * `column` names for it. A write under a struct that may hold null refuses the
 * step where it does, told by a field under it that is never null otherwise;
 * a struct with no such field, or a write inside an `Option`, is a
 * `LowerUnsupportedError`. A transition that declares supplied values takes
 * them as `options.supplied`, typed by it, and the statement holds them as
 * bound values. An input or supplied value the transition's Schema refuses is
 * `Refused`. A written value that calls a custom operation is refused, since
 * SQL cannot tell where the operation refuses, unless `rewritePolicy` lets
 * the lowering read the operation's `total` claim (`ClaimOptions`).
 * Where `transition` is a machine's arm, each part of the refusal is placed
 * under it: `the transition "ApiSpend": no sqlite lowering of …`.
 */
export const toUpdate = <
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
      /** Default `postgres`; it also types what the statement binds (`SqlParam`). */
      readonly dialect?: D
      readonly column?: ColumnName
      readonly whereId?: {
        readonly field: Path.Selector<NoInfer<State>, K>
        readonly value: NoInfer<State[K]>
      }
      readonly foreign?: ForeignLowerings
      /**
       * The rewrites the step's terms go through, after they are specialized
       * under `input` (`Front` from `@doeixd/metakit/kit`); default `Front.standard`.
       */
      readonly front?: Front.Front
    } & ClaimOptions &
      ParameterOptions
  >
): Result.Result<SqlFragment<D>, LowerUnsupportedError | Refused> => {
  const transition = ownTransition(given)
  const asked = askClaims(options)
  if (Result.isFailure(asked)) return namingTransition(transition, Result.fail(asked.failure))
  const supplied = suppliedOf(options)
  if (Result.isFailure(supplied)) return namingTransition(transition, Result.fail(supplied.failure))
  const dialect = options?.dialect
  const column = options?.column
  const foreign = options?.foreign
  const parameterLimit = options?.parameterLimit
  const front = options?.front ?? Front.standard
  const rawWhereId = options?.whereId
  const key = Option.map(Option.fromUndefinedOr(rawWhereId), ({ field, value }) => ({
    field: fieldOf(
      Option.map(transition.stateSchema, schema => schema.ast),
      field,
      'Sql.toUpdate',
    ),
    value,
  }))
  const snapped = {
    ...(dialect === undefined ? {} : { dialect }),
    ...(column === undefined ? {} : { column }),
    ...(foreign === undefined ? {} : { foreign }),
    ...(parameterLimit === undefined ? {} : { parameterLimit }),
    front,
    ...claimsOf(asked.success),
  }
  // cast: the pipeline binds the parameters of `options.dialect`, which is `D` (`postgres` where absent).
  return Pipeline.runSync(sqlPipelines(front).step, {
    table,
    transition,
    input,
    supplied: supplied.success,
    key,
    options: snapped,
  }) as Result.Result<SqlFragment<D>, LowerUnsupportedError | Refused>
}
