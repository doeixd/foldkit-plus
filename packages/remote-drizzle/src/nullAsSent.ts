/** The one answer to whether a column holds nothing: the null the reader of its row is given. */
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { columnKind } from './columnKind.js'
import { isPostgresColumn } from './dialect.js'

/**
 * `read`, what is read of `column`, null exactly where the value sent of it is. A JSON column holds
 * nothing in two ways, SQL's null and the JSON text `null`, and a reader of the row is given null for
 * both; any other column is its own value. SQLite's JSON is text, compared and not parsed: one row
 * whose text is no JSON would fail every other the statement asks of.
 */
export const nullAsSent = (column: AnyColumn, read: AnyColumn | SQL): AnyColumn | SQL => {
  if (columnKind(column) !== 'Json') return read
  if (!isPostgresColumn(column))
    return sql`(case when trim(cast(${read} as text), char(9, 10, 13, 32)) <> 'null' then ${read} end)`
  const typeOf = sql.raw(`${column.getSQLType().toLowerCase()}_typeof`)
  return sql`(case when ${typeOf}(${read}) <> 'null' then ${read} end)`
}
