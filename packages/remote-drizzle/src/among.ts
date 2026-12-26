/**
 * A column held to a list of values, as one parameter however long the list
 * is. A database bounds the parameters of a statement (D1 at 100), and a
 * statement cut in pieces would read each piece at another moment.
 */
import { inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { isPostgresColumn } from './dialect.js'

/** What JSON, and a Postgres array written as text, can carry and give back as it was. */
const carried = (value: unknown): value is string | number | bigint | boolean =>
  typeof value === 'string' ||
  typeof value === 'bigint' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value))

/**
 * Whether `column` holds one of `values`. No row's column holds a null of the
 * list, so those are left out. A list of what one parameter cannot carry
 * (bytes, a number that is not finite) is bound value by value.
 */
export const among = (column: AnyColumn, values: ReadonlyArray<unknown>): SQL => {
  const given = values.filter(value => value !== null && value !== undefined)
  // As the column's driver takes each, so it compares as one bound alone would.
  const bound = given.map(value => column.mapToDriverValue(value) as unknown)
  if (!bound.every(carried)) return inArray(column, given)
  if (isPostgresColumn(column)) {
    const cells = bound.map(value => `"${String(value).replaceAll(/["\\]/g, '\\$&')}"`)
    // As text, which every driver sends alike: the column says what it is an array of.
    return sql`${column} = any(${`{${cells.join(',')}}`})`
  }
  // An integer past 2^53 as text, which an integer column compares as the number.
  const json = JSON.stringify(
    bound.map(value => (typeof value === 'bigint' ? String(value) : value)),
  )
  return sql`${column} in (select value from json_each(${json}))`
}
