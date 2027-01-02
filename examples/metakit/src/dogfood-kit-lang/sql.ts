import type { Result } from 'effect'
import { Expr, Path } from '@doeixd/metakit'
import * as Kit from '@doeixd/metakit/kit'
import * as LanguageSql from '@doeixd/metakit/language/sql'
import { lowering, lowerings, piece, type SqlDialect } from '@doeixd/metakit/operation/sql'
import type { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Sql from '@doeixd/metakit/sql'
import { LoyaltyLanguage, combinePoints, higherOf, loyaltyFront, scalePoints } from './index.js'

export const loyaltySql = lowerings(
  lowering(combinePoints, {
    sqlite: (a, b) => piece`MIN(1000000, (${a} + ${b}))`,
    postgres: (a, b) => piece`LEAST(1000000, (${a} + ${b}))`,
  }),
  lowering(scalePoints, {
    sqlite: (pts, pct) => piece`MIN(1000000, ((${pts} * ${pct}) / 100))`,
    postgres: (pts, pct) => piece`LEAST(1000000, ((${pts} * ${pct}) / 100))`,
  }),
  lowering(higherOf, {
    sqlite: (a, b) => piece`MAX(${a}, ${b})`,
    postgres: (a, b) => piece`GREATEST(${a}, ${b})`,
  }),
)

export const pgLowerings = LanguageSql.sql(LoyaltyLanguage, 'postgres', loyaltySql)
export const sqliteLowerings = LanguageSql.sql(LoyaltyLanguage, 'sqlite', loyaltySql)

export type PlanSqlLowerer = {
  readonly toWhere: <D extends SqlDialect>(
    expr: Kit.Expr<never, boolean | null>,
    dialect: D,
  ) => Result.Result<Sql.SqlFragment<D>, LowerUnsupportedError>
  readonly toValue: <A, D extends SqlDialect>(
    expr: Kit.Expr<never, A>,
    dialect: D,
  ) => Result.Result<Sql.SqlFragment<D>, LowerUnsupportedError>
}

export const SqlSlot = Kit.readerSlot<PlanSqlLowerer>()('loyalty/sql')

export const attachSql = <Plan extends object>(
  plan: Plan,
  evidence: Parameters<typeof Expr.RewritePolicy.verified>[0],
) => {
  const rewritePolicy = Expr.RewritePolicy.verified(evidence)
  return Kit.carry(plan, SqlSlot, {
    toWhere: (expr, dialect) =>
      Sql.toWhere(expr, {
        dialect,
        rowPrefix: Path.root(),
        foreign: LanguageSql.sql(LoyaltyLanguage, dialect, loyaltySql),
        rewritePolicy,
        front: loyaltyFront,
      }),
    toValue: (expr, dialect) =>
      Sql.toValue(expr, {
        dialect,
        rowPrefix: Path.root(),
        foreign: LanguageSql.sql(LoyaltyLanguage, dialect, loyaltySql),
        rewritePolicy,
        front: loyaltyFront,
      }),
  })
}
