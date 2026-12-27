/** What kind of value a column holds: the one table of column types that more than one module asks. */
import { isNoop, type AnyColumn } from 'drizzle-orm'
import { isPostgresColumn } from './dialect.js'

/**
 * - `Text` is compared by a collation. On SQLite any column but the kinds below is, a `customType` too.
 * - `Enum` is a Postgres enum, ordered as its labels were declared.
 * - `Json` is one JSON value, whose own null a driver gives as it gives SQL's.
 * - `Value` is a number, a time, a uuid or bytes, which no collation applies to. A value has one text.
 * - `Spelled` is a Postgres value with several, given as text: a `numeric` finds 1 and 1.0 equal, and an
 *   `interval` a day and 24 hours. Read as a number instead, the two are one to whoever is given them.
 * - `Unknown` is any other Postgres type, a `citext` say, which finds "a" and "A" equal under every
 *   collation. Taken for a `Value` it would be read, linked and deleted for the other.
 */
export type ColumnKind = 'Text' | 'Enum' | 'Json' | 'Value' | 'Spelled' | 'Unknown'

const text = /^(?:text|varchar|character varying|char|character|bpchar)\b/i
const json = /^jsonb?$/i
const spelled = /^(?:numeric|decimal|interval)\b/i
const value =
  /^(?:uuid|smallint|integer|bigint|int[248]?|(?:small|big)?serial|real|double precision|float[48]?|bool(?:ean)?|date|time(?:stamp)?(?:tz)?|bytea|inet|cidr|macaddr8?)\b/i

/** Whether a `customType` makes something else of the text its column holds: `fromDriver`. */
export const decodes = (column: AnyColumn): boolean =>
  column.columnType === 'PgCustomColumn' && !isNoop(column.mapFromDriverValue)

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
  if (spelled.test(type))
    return decodes(column) || /^(?:number|bigint)/.test(String(column.dataType))
      ? 'Value'
      : 'Spelled'
  return json.test(type) ? 'Json' : value.test(type) ? 'Value' : 'Unknown'
}
