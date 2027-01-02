/** The SQL lowering of `arr.has`: whether a list held in a column has an element equal to a needle, as evaluation compares them. */
import * as Node from './node.js'
import { wellFormedSqlite } from './sqlElementAt.js'
import { exactText, exactValue } from './sqlExact.js'
import { q, joined, sqlBool, unsupported, Sql, type SqlDialect } from './sqlPieces.js'
import { isNull, nullTests } from './sqlNull.js'
import type { SameKindLowerer } from './sqlOperandKinds.js'
import { elementHazards, needleKind } from './sqlShapes.js'
import {
  both,
  combineChecks,
  nonFiniteScreens,
  nullOnRefusal,
  operandScreens,
} from './sqlBuilders.js'

/**
 * `body` where no operand is null, and null where one is. A literal is not null,
 * and its test is left out: Postgres cannot type a parameter that only meets `IS NULL`.
 */
const nullDecides = (operands: ReadonlyArray<readonly [Node.Node, Sql]>, body: Sql): Sql => {
  const checks = nullTests(operands)
  return checks.length === 0 ? q`(${body})` : nullOnRefusal(joined(checks, ' OR '), body)
}

/** A json_each text element may contain escaped lone surrogates. Read it as
 * arr.at does. A GLOB built from the needle can exceed SQLite's pattern limit. */
const hasMatch = (
  dialect: SqlDialect,
  kind: ReturnType<typeof needleKind>,
  element: Sql,
  type: Sql,
  needle: Sql,
): Sql => {
  switch (kind) {
    case 'boolean':
      return q`${type} = (CASE WHEN ${needle} THEN 'true' ELSE 'false' END)`
    case 'number':
      return q`${type} IN ('integer', 'real') AND ${element} = ${needle}`
    case 'text':
      return q`${type} = 'text' AND ${exactText(dialect, wellFormedSqlite(element))} = ${needle}`
    case 'unknown':
      return sqlBool(dialect, false)
  }
}

// Evaluation refuses a needle or any element holding a NUL or a number that is not
// finite, wherever a match is: those are tested before the match.
export const lowerHas: SameKindLowerer<'arr.has'> = ({ args }, _proof, ctx) => {
  const hazards = elementHazards(args[0]!)
  if (ctx.check === true && (ctx.dialect === 'sqlite' || hazards.nonFinite)) {
    return unsupported(
      `arr.has in a CHECK on ${ctx.dialect}: testing elements requires a subquery, which a CHECK cannot hold`,
    )
  }
  return both(args, ctx, (list, value) => {
    const needleRefuses = combineChecks([
      ...operandScreens(ctx.dialect, [[args[1]!, value]], { nul: true, nan: false }),
      ...nonFiniteScreens(ctx.dialect, [[args[1]!, value]]),
    ])
    const refusing = (elementRefuses: Sql, answer: Sql) =>
      needleRefuses.length === 0 && elementRefuses.length === 0
        ? answer
        : q`(CASE${needleRefuses.length === 0 ? Sql.empty : q` WHEN ${needleRefuses} THEN NULL`}${
            elementRefuses.length === 0 ? Sql.empty : q` WHEN ${elementRefuses} THEN NULL`
          } ELSE ${answer} END)`
    if (ctx.dialect === 'postgres') {
      // Postgres stores no NUL; a `double precision[]` holds infinities and NaN.
      const elementRefuses = hazards.nonFinite
        ? q`EXISTS (SELECT 1 FROM unnest(${list}) AS "__each"("value") WHERE "__each"."value" IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8))`
        : Sql.empty
      return nullDecides(
        [
          [args[0]!, list],
          [args[1]!, value],
        ],
        refusing(
          elementRefuses,
          q`COALESCE(${exactValue(ctx.dialect, value)} = ANY(${exactValue(ctx.dialect, list)}), ${sqlBool(ctx.dialect, false)})`,
        ),
      )
    }
    // `json_each` has columns of its own (`value`, `key`, `type`, `json`, `path` and more),
    // which an unqualified column of the row's would name inside the subquery, its
    // argument included. The row's list and needle are read in a derived table that
    // has no FROM of its own, so they name the row's columns, and the rest is qualified.
    const needle = q`"__has"."needle"`
    const element = q`"__each"."value"`
    const type = q`"__each"."type"`
    const each = (where: Sql) =>
      q`EXISTS (SELECT 1 FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each" WHERE ${where})`
    const elementRefuses = [
      ...(hazards.nul ? [q`(${type} = 'text' AND instr(${element}, char(0)) > 0)`] : []),
      ...(hazards.nonFinite ? [q`(${type} = 'real' AND abs(${element}) = 9e999)`] : []),
    ]
    return q`(CASE WHEN ${isNull(q`(${list})`)} OR ${isNull(q`(${value})`)} THEN NULL ELSE ${refusing(
      elementRefuses.length === 0 ? Sql.empty : each(joined(elementRefuses, ' OR ')),
      each(hasMatch(ctx.dialect, needleKind(args[1]!), element, type, needle)),
    )} END)`
  })
}
