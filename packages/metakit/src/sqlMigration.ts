/**
 * SQL lowerings for `@doeixd/metakit/migration`: `migrationPreflight`,
 * `migrationPreflightPartial`, `migrationUpdate`, and `migrationSelect`.
 *
 * All lowerers rebuild `fromSchema`/`toSchema`/`suppliedSchema` via `rebuilt`,
 * refuse `Schema.Redacted` reads/writes with `LowerUnsupportedError`, and
 * enforce the full `toSchema` fit screen (non-nullability, `kindRule`,
 * `literalRules`, and `Expr.rulesOfExact(rebuilt(toSchema))`) atomically.
 */
import { type AskedOptions } from './optionReads.js'
import { Option, Result, type Schema } from 'effect'
import * as Expr from './expr.js'
import type { Migration } from './migrationTypes.js'
import * as Node from './node.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { run as runFront, standard as defaultFront, type Front } from './passes/front.js'
import { specializingFront } from './passes/specialize.js'
import * as Path from './path.js'
import {
  collectRedactedPaths,
  findRedactedFlowViolation,
  nodeReadsRedacted,
} from './redactedFlow.js'
import { rebuilt } from './schemaRebuild.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import { literalRules, nullableKindCheck, withSchemaAst } from './sqlCheckExact.js'
import { lowerKept, lowerPredicate, type SqlDialect } from './sqlLowering.js'
import {
  checkNoExtraRecordFields,
  collectStructColumns,
  extractColumnNode,
  fromNonNullChecks,
  structsGiven,
  substituteToRule,
  type LoweredColumn,
  type TargetColumn,
} from './sqlMigrationPrep.js'
import {
  holdsSymbol,
  isBareNull,
  joined,
  q,
  Sql,
  sqlBool,
  sqlIsTrue,
  unsupportedError,
} from './sqlPieces.js'
import { foldRefusalIn } from './sqlRelatedRows.js'
import { rowsOfSchema } from './sqlPresence.js'
import { quoteIdentFor } from './sqlRender.js'
import {
  askClaims,
  claimUnder,
  exactCheck,
  lowerCheckPartial,
  suppliedOf,
  totalUnder,
  type ClaimOptions,
  type PartialCheck,
  type SuppliedOptionsArgs,
} from './sqlStatements.js'
import { defaultColumn, renderer, type ColumnName, type SqlFragment } from './sqlText.js'

const fromRow = Path.of<{ readonly from: object }>().from

/**
 * Options shared by `Sql.migrationPreflight`, `Sql.migrationUpdate`, and
 * `Sql.migrationSelect`. A migration that declares supplied values also takes
 * them as `supplied`, typed by it (`SuppliedOptionsArgs`).
 */
export interface SqlMigrationOptions<D extends SqlDialect = 'postgres'> extends ClaimOptions {
  /** Default `'postgres'`; also types the bound parameter array. */
  readonly dialect?: D
  readonly column?: ColumnName
  readonly foreign?: ForeignLowerings
  readonly front?: Front
  /** Only for `migrationPreflight*`: whether to check `fromSchema` rules as well (default `true`). */
  readonly includeFromChecks?: boolean
}

interface PreparedMigration {
  readonly dialect: SqlDialect
  readonly fromRebuilt: Schema.Top
  readonly toRebuilt: Schema.Top
  readonly isTotal: boolean
  readonly whenSql: Sql
  readonly columns: ReadonlyArray<LoweredColumn>
  readonly anyRefused: Sql
  readonly toFitSql: Sql
  readonly toOmitted: ReadonlyArray<Expr.UnreadCheck>
}

interface SnapshottedMigrationOptions<D extends SqlDialect> {
  readonly dialect: D
  readonly column: ColumnName
  readonly foreign: ForeignLowerings | undefined
  readonly front: Front
  readonly includeFromChecks: boolean
  readonly asked: AskedOptions<'implementations'>
  readonly supplied: unknown
}

const snapshotMigrationOptions = <D extends SqlDialect>(
  options: SqlMigrationOptions<D> | undefined,
): Result.Result<SnapshottedMigrationOptions<D>, LowerUnsupportedError> =>
  Result.gen(function* () {
    const asked = yield* askClaims(options)
    const supplied = yield* suppliedOf(options)
    return {
      // cast: default dialect is `'postgres'` when absent, matching the public type parameter default.
      dialect: (options?.dialect ?? 'postgres') as D,
      column: options?.column ?? defaultColumn,
      foreign: options?.foreign,
      front: options?.front ?? defaultFront,
      includeFromChecks: options?.includeFromChecks !== false,
      asked,
      supplied,
    }
  })

const prepareMigration = <From, To, Supplied, D extends SqlDialect>(
  migration: Migration<From, To, Supplied>,
  options: SnapshottedMigrationOptions<D>,
  context: string,
): Result.Result<PreparedMigration, LowerUnsupportedError> => {
  const dialect: SqlDialect = options.dialect
  const fromRebuilt = rebuilt(migration.fromSchema)
  const toRebuilt = rebuilt(migration.toSchema)
  const suppliedRebuilt = Option.map(migration.suppliedSchema, rebuilt)

  const sourceRedacted: Array<ReadonlyArray<string>> = [
    ...collectRedactedPaths(fromRebuilt.ast, ['from']),
    ...(Option.isSome(suppliedRebuilt)
      ? collectRedactedPaths(suppliedRebuilt.value.ast, ['supplied'])
      : []),
  ]
  const whenRedacted = nodeReadsRedacted(migration.when.node, sourceRedacted)
  if (Option.isSome(whenRedacted)) {
    return Result.fail(
      unsupportedError(
        `${context}: guard reads redacted place "${whenRedacted.value.join('.')}", which SQL refuses`,
      ),
    )
  }
  const leak = findRedactedFlowViolation(migration.transform.node, toRebuilt.ast, sourceRedacted)
  if (Option.isSome(leak)) {
    return Result.fail(
      unsupportedError(
        `${context}: transform leaks redacted place "${leak.value.source.join('.')}" to "${leak.value.target.join('.')}"`,
      ),
    )
  }
  const transformRedacted = nodeReadsRedacted(migration.transform.node, sourceRedacted)
  if (Option.isSome(transformRedacted)) {
    return Result.fail(
      unsupportedError(
        `${context}: transform reads redacted place "${transformRedacted.value.join('.')}", which SQL refuses`,
      ),
    )
  }
  if (collectRedactedPaths(toRebuilt.ast, []).length > 0) {
    return Result.fail(
      unsupportedError(`${context}: target Schema contains Schema.Redacted, which SQL refuses`),
    )
  }

  let suppliedValue: unknown = {}
  if (Option.isSome(migration.keeps.supplied)) {
    const checked = migration.keeps.supplied.value(options.supplied)
    if (Result.isFailure(checked)) {
      return Result.fail(
        unsupportedError(`${context}: supplied values are missing or invalid for suppliedSchema`),
      )
    }
    if (holdsSymbol(checked.success)) {
      return Result.fail(
        unsupportedError(`${context}: supplied values hold a symbol, which SQL cannot bind`),
      )
    }
    suppliedValue = checked.success
  }

  const baseFront = options.front
  const front = specializingFront(
    {
      partial: { supplied: suppliedValue },
      foreign: options.asked.implementations,
      rewritePolicy: options.asked.rewritePolicy,
    },
    baseFront,
  )
  const prepareNode = (node: Node.Node): Node.Node =>
    withSchemaAst(runFront(front, node), fromRebuilt.ast, ['from'])

  const targetColumns: Array<TargetColumn> = []
  const structs: Array<ReadonlyArray<string>> = []
  const collected = collectStructColumns(toRebuilt.ast, [], targetColumns, context, structs)
  if (Result.isFailure(collected)) return Result.fail(collected.failure)

  const preparedWhen = prepareNode(migration.when.node)
  const preparedTransform = prepareNode(migration.transform.node)

  const whenFold = foldRefusalIn(preparedWhen)
  if (Option.isSome(whenFold)) return Result.fail(whenFold.value)

  const extraCheck = checkNoExtraRecordFields(
    preparedTransform,
    targetColumns.map(c => c.target),
  )
  if (Result.isFailure(extraCheck)) {
    return Result.fail(unsupportedError(`${context}: ${extraCheck.failure}`))
  }

  const total = totalUnder(options.asked)
  const claim = claimUnder(options.asked)
  const lowerOpts = { dialect, rowPrefix: fromRow, total, claim }

  const whenSqlRes = lowerPredicate(preparedWhen, lowerOpts, `${context} guard`)
  if (Result.isFailure(whenSqlRes)) return Result.fail(whenSqlRes.failure)

  const columns: Array<LoweredColumn> = []
  const refusals: Array<Sql> = []
  for (const col of targetColumns) {
    const extracted = extractColumnNode(preparedTransform, col.target, col.nullable)
    if (Result.isFailure(extracted)) {
      return Result.fail(unsupportedError(`${context}: ${extracted.failure}`))
    }
    const expr = withSchemaAst(extracted.success, fromRebuilt.ast, ['from'])
    const fold = foldRefusalIn(expr)
    if (Option.isSome(fold)) return Result.fail(fold.value)
    const opLabel = `${context} column "${Path.format(col.target)}"`
    const kept = lowerKept(expr, lowerOpts, opLabel)
    if (Result.isFailure(kept)) return Result.fail(kept.failure)
    const normalized = normalizeNegativeZero(dialect, expr, kept.success.value, {
      targetAst: Option.some(col.ast),
      context: opLabel,
    })
    if (Result.isFailure(normalized)) return Result.fail(normalized.failure)
    if (kept.success.refused.length > 0) refusals.push(kept.success.refused)
    columns.push({ ...col, expr, sql: normalized.success, refused: kept.success.refused })
  }

  const colByKey = new Map(columns.map(c => [JSON.stringify(c.target), c]))
  const toFitParts: Array<Sql> = []
  const toOmitted: Array<Expr.UnreadCheck> = []

  for (const col of columns) {
    if (col.nullable) continue
    // Postgres cannot give a type to a parameter that only IS NOT NULL reads, and a literal's answer is known.
    if (!Node.$is('Lit')(col.expr)) toFitParts.push(q`((${col.sql}) IS NOT NULL)`)
    else if (isBareNull(col.sql)) toFitParts.push(sqlBool(dialect, false))
  }
  const given = structsGiven(preparedTransform, structs, columns)
  if (Result.isFailure(given)) {
    return Result.fail(unsupportedError(`${context}: ${given.failure}`))
  }
  for (const each of given.success) {
    const annotated = withSchemaAst(each, fromRebuilt.ast, ['from'])
    const lowered = lowerPredicate(annotated, { ...lowerOpts, check: true }, `${context} structs`)
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    toFitParts.push(sqlIsTrue(dialect, lowered.success))
  }

  const { rules: toRules, unread: toUnread } = Expr.rulesOfExact(toRebuilt)
  for (const check of toUnread) {
    const col = colByKey.get(JSON.stringify(check.at))
    const kindSql =
      col !== undefined
        ? Option.flatMap(check.id, id => nullableKindCheck(id, q`(${col.sql})`, dialect))
        : Option.none()
    if (Option.isSome(kindSql)) toFitParts.push(...kindSql.value)
    else toOmitted.push(check)
  }

  for (const rule of toRules) {
    const substituted = substituteToRule(rule.expr.node, colByKey)
    if (Result.isFailure(substituted)) {
      toOmitted.push({ at: rule.at, id: Option.none(), describe: substituted.failure })
      continue
    }
    const annotated = withSchemaAst(substituted.success, fromRebuilt.ast, ['from'])
    const lowered = lowerPredicate(annotated, { ...lowerOpts, check: true }, `${context} toSchema`)
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    toFitParts.push(lowered.success)
  }

  const literals = literalRules(toRebuilt.ast)
  toOmitted.push(...literals.omitted)
  for (const [at, rule] of literals.rules) {
    const substituted = substituteToRule(rule, colByKey)
    if (Result.isFailure(substituted)) {
      toOmitted.push({ at, id: Option.none(), describe: substituted.failure })
      continue
    }
    const annotated = withSchemaAst(substituted.success, fromRebuilt.ast, ['from'])
    const lowered = lowerPredicate(annotated, { ...lowerOpts, check: true }, `${context} literals`)
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    toFitParts.push(lowered.success)
  }

  const toFitSql =
    toFitParts.length === 0
      ? sqlBool(dialect, true)
      : q`(${sqlIsTrue(dialect, joined(toFitParts, ' AND '))})`
  const anyRefused = refusals.length === 0 ? Sql.empty : joined(refusals, ' OR ')

  return Result.succeed({
    dialect,
    fromRebuilt,
    toRebuilt,
    isTotal: migration.isTotal,
    whenSql: whenSqlRes.success,
    columns,
    anyRefused,
    toFitSql,
    toOmitted,
  })
}

/** Reads the rows as they were, and names the columns of the rows they become. */
const migrationRenderer = <D extends SqlDialect>(
  { dialect, column, foreign }: SnapshottedMigrationOptions<D>,
  { fromRebuilt, toRebuilt }: PreparedMigration,
  table: string,
) =>
  renderer<D>({
    dialect,
    column,
    rows: rowsOfSchema(Option.some(fromRebuilt)),
    into: rowsOfSchema(Option.some(toRebuilt)),
    inline: false,
    foreign,
    table,
  })

const succeedingWhere = (prep: PreparedMigration): Sql => {
  const f = sqlBool(prep.dialect, false)
  const branches: Array<Sql> = []
  if (!prep.isTotal) branches.push(q`WHEN NOT (${sqlIsTrue(prep.dialect, prep.whenSql)}) THEN ${f}`)
  if (prep.anyRefused.length > 0) branches.push(q`WHEN (${prep.anyRefused}) THEN ${f}`)
  if (branches.length === 0) return prep.toFitSql
  return q`(CASE ${joined(branches, ' ')} ELSE ${prep.toFitSql} END)`
}

/**
 * Parameterized `SELECT * FROM <table> WHERE ...` finding every row that would
 * fail `Migration.run`, returning any checks SQL could not enforce in `omitted`.
 */
export const migrationPreflightPartial = <From, To, Supplied, D extends SqlDialect = 'postgres'>(
  table: string,
  migration: Migration<From, To, Supplied>,
  ...[options]: SuppliedOptionsArgs<Supplied, SqlMigrationOptions<D>>
): Result.Result<PartialCheck<SqlFragment<D>>, LowerUnsupportedError> => {
  const snapped = snapshotMigrationOptions(options)
  if (Result.isFailure(snapped)) return Result.fail(snapped.failure)
  const snap = snapped.success
  const dialect = snap.dialect
  const quotedTable = quoteIdentFor(table, dialect, 'table name')
  if (Result.isFailure(quotedTable)) return Result.fail(quotedTable.failure)
  const prepRes = prepareMigration(migration, snap, 'Sql.migrationPreflight')
  if (Result.isFailure(prepRes)) return Result.fail(prepRes.failure)
  const prep = prepRes.success
  const omitted: Array<Expr.UnreadCheck> = []
  const branches: Array<Sql> = []
  const t = sqlBool(dialect, true)

  if (snap.includeFromChecks) {
    const fromNonNull = fromNonNullChecks(prep.fromRebuilt, 'Sql.migrationPreflight')
    if (Result.isFailure(fromNonNull)) return Result.fail(fromNonNull.failure)
    const fromCheck = lowerCheckPartial(prep.fromRebuilt, dialect)
    if (Result.isFailure(fromCheck)) return Result.fail(fromCheck.failure)
    omitted.push(...fromCheck.success.omitted)
    const fromParts = [...fromNonNull.success, fromCheck.success.sql]
    branches.push(q`WHEN NOT (${sqlIsTrue(dialect, joined(fromParts, ' AND '))}) THEN ${t}`)
  }
  if (!prep.isTotal) branches.push(q`WHEN NOT (${sqlIsTrue(dialect, prep.whenSql)}) THEN ${t}`)
  if (prep.anyRefused.length > 0) branches.push(q`WHEN (${prep.anyRefused}) THEN ${t}`)
  omitted.push(...prep.toOmitted)

  const whereSql =
    branches.length === 0
      ? q`NOT (${prep.toFitSql})`
      : q`(CASE ${joined(branches, ' ')} ELSE NOT (${prep.toFitSql}) END)`

  const { params, render } = migrationRenderer(snap, prep, table)
  return Result.map(render(whereSql), predicate => ({
    sql: { text: `SELECT * FROM ${quotedTable.success} WHERE ${predicate}`, params },
    omitted,
  }))
}

/**
 * Exact pre-flight `SELECT * FROM <table> WHERE ...` finding every row that
 * would fail `Migration.run`. Refuses with `LowerUnsupportedError` on any
 * Schema check SQL cannot state faithfully.
 */
export const migrationPreflight = <From, To, Supplied, D extends SqlDialect = 'postgres'>(
  table: string,
  migration: Migration<From, To, Supplied>,
  ...options: SuppliedOptionsArgs<Supplied, SqlMigrationOptions<D>>
): Result.Result<SqlFragment<D>, LowerUnsupportedError> =>
  Result.flatMap(
    migrationPreflightPartial<From, To, Supplied, D>(table, migration, ...options),
    exactCheck,
  )

const isIdentityColumn = (col: LoweredColumn): boolean => {
  const expr = col.expr
  if (!Node.$is('Path')(expr) || expr.bound !== undefined) return false
  return (
    expr.segments.length === col.target.length + 1 &&
    expr.segments[0] === 'from' &&
    col.target.every((seg, i) => expr.segments[i + 1] === seg)
  )
}

/**
 * Parameterized `UPDATE <table> SET ... WHERE ...` for same-table struct
 * migrations, setting only changed/new columns and enforcing the full
 * `toSchema` fit screen atomically in `WHERE`.
 */
export const migrationUpdate = <From, To, Supplied, D extends SqlDialect = 'postgres'>(
  table: string,
  migration: Migration<From, To, Supplied>,
  ...[options]: SuppliedOptionsArgs<Supplied, SqlMigrationOptions<D>>
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => {
  const snapped = snapshotMigrationOptions(options)
  if (Result.isFailure(snapped)) return Result.fail(snapped.failure)
  const snap = snapped.success
  const dialect = snap.dialect
  const quotedTable = quoteIdentFor(table, dialect, 'table name')
  if (Result.isFailure(quotedTable)) return Result.fail(quotedTable.failure)
  const prepRes = prepareMigration(migration, snap, 'Sql.migrationUpdate')
  if (Result.isFailure(prepRes)) return Result.fail(prepRes.failure)
  const prep = prepRes.success
  const exact = exactCheck({ sql: prep, omitted: prep.toOmitted })
  if (Result.isFailure(exact)) return Result.fail(exact.failure)

  const changed = prep.columns.filter(col => !isIdentityColumn(col))
  if (changed.length === 0) {
    return Result.fail(unsupportedError('Sql.migrationUpdate: migration changes no columns to SET'))
  }

  const { params, column, render } = migrationRenderer(snap, prep, table)
  const assignments: Array<string> = []
  for (const col of changed) {
    const colName = column(col.target)
    if (Result.isFailure(colName)) return Result.fail(colName.failure)
    const rhs = render(col.sql)
    if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
    assignments.push(`${colName.success} = ${rhs.success}`)
  }
  const whereRes = render(succeedingWhere(prep))
  if (Result.isFailure(whereRes)) return Result.fail(whereRes.failure)
  return Result.succeed({
    text: `UPDATE ${quotedTable.success} SET ${assignments.join(', ')} WHERE ${whereRes.success}`,
    params,
  })
}

/**
 * Parameterized `SELECT <expr> AS <col>, ... FROM <fromTable> WHERE ...`
 * projecting every column of `toSchema` and enforcing the full `toSchema` fit
 * screen atomically in `WHERE`.
 */
export const migrationSelect = <From, To, Supplied, D extends SqlDialect = 'postgres'>(
  fromTable: string,
  migration: Migration<From, To, Supplied>,
  ...[options]: SuppliedOptionsArgs<Supplied, SqlMigrationOptions<D>>
): Result.Result<SqlFragment<D>, LowerUnsupportedError> => {
  const snapped = snapshotMigrationOptions(options)
  if (Result.isFailure(snapped)) return Result.fail(snapped.failure)
  const snap = snapped.success
  const dialect = snap.dialect
  const quotedTable = quoteIdentFor(fromTable, dialect, 'table name')
  if (Result.isFailure(quotedTable)) return Result.fail(quotedTable.failure)
  const prepRes = prepareMigration(migration, snap, 'Sql.migrationSelect')
  if (Result.isFailure(prepRes)) return Result.fail(prepRes.failure)
  const prep = prepRes.success
  const exact = exactCheck({ sql: prep, omitted: prep.toOmitted })
  if (Result.isFailure(exact)) return Result.fail(exact.failure)

  const { params, column, render } = migrationRenderer(snap, prep, fromTable)
  const projections: Array<string> = []
  for (const col of prep.columns) {
    const colName = column(col.target)
    if (Result.isFailure(colName)) return Result.fail(colName.failure)
    const exprSql = render(col.sql)
    if (Result.isFailure(exprSql)) return Result.fail(exprSql.failure)
    projections.push(`${exprSql.success} AS ${colName.success}`)
  }
  const whereRes = render(succeedingWhere(prep))
  if (Result.isFailure(whereRes)) return Result.fail(whereRes.failure)
  return Result.succeed({
    text: `SELECT ${projections.join(', ')} FROM ${quotedTable.success} WHERE ${whereRes.success}`,
    params,
  })
}
