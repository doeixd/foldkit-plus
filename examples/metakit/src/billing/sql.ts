/**
 * Server-only SQL lowerings for the Billing DSL.
 *
 * Kept separate from `./index.js` so browser bundles ship no SQL code.
 */
import type { Result } from 'effect'
import { type Expr, Path } from '@doeixd/metakit'
import * as Kit from '@doeixd/metakit/kit'
import * as LanguageSql from '@doeixd/metakit/language/sql'
import { lowering, lowerings, piece, type SqlDialect } from '@doeixd/metakit/operation/sql'
import type { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Sql from '@doeixd/metakit/sql'
import { applyBps, billingFront, BillingLanguage, stackDiscounts } from './index.js'

/** SQL lowerings for the Billing DSL's primitive operations on SQLite and Postgres. */
export const billingSql = lowerings(
  lowering(stackDiscounts, {
    sqlite: (a, b) => piece`MIN(10000, (${a} + ${b}))`,
    postgres: (a, b) => piece`LEAST(10000, (${a} + ${b}))`,
  }),
  lowering(applyBps, {
    sqlite: (amount, bps) => piece`(${amount} - ((${amount} * ${bps}) / 10000))`,
    postgres: (amount, bps) => piece`(${amount} - ((${amount} * ${bps}) / 10000))`,
  }),
)

/** Verified SQL lowerings per dialect against `BillingLanguage`. */
export const billingSqlFor = (dialect: SqlDialect) =>
  LanguageSql.sql(BillingLanguage, dialect, billingSql)

export type PlanSqlLowerer = (
  expr: Kit.Expr<never, boolean | null>,
  dialect: SqlDialect,
) => Result.Result<Sql.SqlFragment, LowerUnsupportedError>

/** Server-only reader slot carrying SQL predicate lowering on a built billing plan. */
export const SqlSlot = Kit.readerSlot<PlanSqlLowerer>()('billing/sql')

/** Attach the server-only SQL lowering reader to a built billing plan via `Kit.carry`. */
export const withSql = <P extends object>(
  builtPlan: P,
  options?: { readonly rewritePolicy?: Expr.ForeignRewritePolicy },
) =>
  Kit.carry(builtPlan, SqlSlot, (expr, dialect) =>
    Sql.toWhere(expr, {
      dialect,
      rowPrefix: Path.root(),
      foreign: billingSqlFor(dialect),
      front: billingFront,
      ...(options?.rewritePolicy === undefined ? {} : { rewritePolicy: options.rewritePolicy }),
    }),
  )

/** Lower a boolean derived field of a SQL-enabled plan to a parameterized SQL `WHERE` fragment. */
export const lowerPredicate = <
  Owner extends string,
  Env,
  Acc extends Readonly<Record<string, Kit.Expr<Env, unknown>>>,
  K extends keyof Acc & string,
>(
  sqlPlan: Kit.Carried<
    Kit.StagedPlan<Owner, Kit.PathAccessor<Env, Env>, Acc, Kit.Expr<Env, unknown>>,
    'billing/sql',
    PlanSqlLowerer
  >,
  ref: Kit.Ref<NoInfer<Owner>, K, Kit.Expr<NoInfer<Env>, boolean | null>>,
  dialect: SqlDialect,
) => {
  const resolved = Kit.resolve(sqlPlan.refs, ref, 'BillingSql.lowerPredicate')
  return Kit.readerOf(sqlPlan, SqlSlot)(resolved.def, dialect)
}
