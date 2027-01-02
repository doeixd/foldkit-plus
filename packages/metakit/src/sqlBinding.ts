/** How many parameters a statement binds, and a list written as one of them. */
import { Option, Result } from 'effect'
import { wellFormed } from './portable.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { type SqlDialect, type SqlPiece, unsupportedError } from './sqlPieces.js'
import { inlineLiteral, parameterCast } from './sqlRender.js'

/** What a caller says of the database a statement is for. */
export interface ParameterOptions {
  /**
   * The most parameters the database binds in one statement, past which the
   * statement is refused by name as it is written. Default: SQLite's 32,766 or
   * Postgres's 65,535; Cloudflare D1 binds 100.
   */
  readonly parameterLimit?: number | undefined
}

/** SQLite's `SQLITE_MAX_VARIABLE_NUMBER` since 3.32, and the 16-bit parameter count of Postgres's protocol. */
const PARAMETER_LIMIT = { sqlite: 32_766, postgres: 65_535 } as const satisfies Record<
  SqlDialect,
  number
>

/** The refusal of a statement that binds `count` parameters where its database takes fewer, or none. */
export const parameterRefusal = (
  dialect: SqlDialect,
  count: number,
  stated: number | undefined,
): Option.Option<LowerUnsupportedError> => {
  const limit = stated ?? PARAMETER_LIMIT[dialect]
  if (!Number.isSafeInteger(limit) || limit < 0) {
    return Option.some(
      unsupportedError(
        `parameterLimit is ${typeof limit === 'number' ? limit : `a ${typeof limit}`}, which is no count of parameters`,
      ),
    )
  }
  return count > limit
    ? Option.some(
        unsupportedError(
          `${dialect} binds at most ${limit} parameters in one statement, and this one binds more`,
        ),
      )
    : Option.none()
}

/** A list as the one value that carries it: JSON on SQLite, and on Postgres an array as text, which every driver sends alike. */
const listText = (dialect: SqlDialect, items: ReadonlyArray<string | number | boolean>): string => {
  const read = items.map(item => (typeof item === 'string' ? wellFormed(item) : item))
  return dialect === 'sqlite'
    ? JSON.stringify(read)
    : `{${read.map(item => `"${String(item).replaceAll(/["\\]/g, '\\$&')}"`).join(',')}}`
}

/**
 * An `Among` piece, which binds its list as one parameter, in a query library's
 * SQL: `text` makes a piece of SQL text, `param` a bound value and `join` one
 * after another. What is asked to be in the list is written before it.
 */
export const amongParameter = <Out>(
  { items, exact }: Extract<SqlPiece, { readonly _tag: 'Among' }>,
  dialect: SqlDialect,
  text: (sql: string) => Out,
  param: (value: string) => Out,
  join: (parts: ReadonlyArray<Out>) => Out,
): Out => {
  const value = param(listText(dialect, items))
  if (dialect === 'sqlite') {
    return join([text(' IN (SELECT "value" FROM json_each('), value, text('))')])
  }
  // Text is left to take the type of what it meets: a `uuid` or an enum has no `=` with `text`.
  const [, cast] = items.every(item => typeof item === 'string')
    ? ['', '']
    : parameterCast(items, 'operand', dialect)
  return join([text(' = ANY('), value, text(`${cast}${exact ? ' COLLATE "C"' : ''})`)])
}

/** `Among` where nothing is bound: its items in the text. */
export const amongInline = (
  dialect: SqlDialect,
  items: ReadonlyArray<string | number | boolean>,
  exact: boolean,
): Result.Result<string, LowerUnsupportedError> =>
  Result.map(
    Result.all(items.map(item => inlineLiteral(item, dialect))),
    texts => ` IN (${texts.map(text => (exact ? `${text} COLLATE "C"` : text)).join(', ')})`,
  )
