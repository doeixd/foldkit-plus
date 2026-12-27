/** What kind of value a column holds: the one table of column types that more than one module asks. */
import type { AnyColumn } from 'drizzle-orm'
import { isPostgresColumn } from './dialect.js'

/**
 * - `Text` is compared by a collation. On SQLite any column but the kinds below is, a `customType` too.
 * - `Enum` is a Postgres enum, ordered as its labels were declared.
 * - `Json` is one JSON value, whose own null a driver gives as it gives SQL's.
 * - `Value` is a number, a time, a uuid or bytes, which no collation applies to. Each has one text for
 *   a value, but a `numeric`, whose 1 is 1.0, and an `interval`.
 * - `Unknown` is any other Postgres type, a `citext` say, which finds "a" and "A" equal under every
 *   collation. Taken for a `Value` it would be read, linked and deleted for the other.
 */
export type ColumnKind = 'Text' | 'Enum' | 'Json' | 'Value' | 'Unknown'

const text = /^(?:text|varchar|character varying|char|character|bpchar)\b/i
const json = /^jsonb?$/i
const value =
  /^(?:uuid|smallint|integer|bigint|int[248]?|(?:small|big)?serial|numeric|decimal|real|double precision|float[48]?|bool(?:ean)?|date|time(?:stamp)?(?:tz)?|interval|bytea|inet|cidr|macaddr8?)\b/i

/** Of a Postgres column by its SQL type, which a `customType` says too; of a SQLite one by Drizzle's class. */
export const columnKind = (column: AnyColumn): ColumnKind => {
  if (!isPostgresColumn(column)) {
    if (/^SQLite(?:Text|Blob)Json$/.test(column.columnType)) return 'Json'
    return /^SQLite(?:Integer|Real|Timestamp|Boolean)$/.test(column.columnType) ? 'Value' : 'Text'
  }
  if (column.columnType.startsWith('PgEnum')) return 'Enum'
  const type = column.getSQLType()
  if (text.test(type)) return 'Text'
  // Drizzle says of an array the type of one element, and its `dimensions`.
  if ('dimensions' in column && Number(column.dimensions) > 0) return 'Value'
  return json.test(type) ? 'Json' : value.test(type) ? 'Value' : 'Unknown'
}
