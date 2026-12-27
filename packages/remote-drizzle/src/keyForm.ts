/**
 * How a cursor carries what a row holds in a column its order reads. The
 * driver's value may hold less: a `Date` drops the microseconds Postgres keeps,
 * and a number the digits of a `numeric` or a wide `bigint`. A page that ended at
 * such a value began again at the same row, or passed over the rows beside it.
 *
 * So a key is read as the database writes it, in a form that is the same
 * whatever the session's `TimeZone`, `DateStyle` or `extra_float_digits`, and is
 * compared as the column's type, which leaves the column its index. A cursor
 * comes from outside: a form says which values it takes, so one the type cannot
 * hold is a refused cursor and not a failure of the database.
 */
import { readsAs } from '@doeixd/metakit/sql/writer'
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Data, Option, Schema } from 'effect'
import { columnKind } from './columnKind.js'
import { isPostgresColumn } from './dialect.js'
import { nullAsSent } from './nullAsSent.js'

export interface KeyForm {
  /** What is selected for the key, where the column itself would lose some of it. */
  readonly select: Option.Option<SQL>
  /** What was selected, as the cursor carries it. */
  readonly carried: (read: unknown) => unknown
  /** A value a cursor carries, as the column compares it; none where the type cannot hold it. */
  readonly bind: (value: unknown) => Option.Option<SQL>
}

const itself = (value: unknown): unknown => value

/** `value` as a constant of `type`: sent as text, which no driver converts on the way. */
const constant = (value: unknown, type: string): SQL =>
  sql`cast(cast(${String(value)} as text) as ${sql.raw(type)})`

const form = (
  type: string,
  holds: (value: unknown) => boolean,
  select?: SQL,
  carried: KeyForm['carried'] = itself,
): KeyForm => ({
  select: Option.fromUndefinedOr(select),
  carried,
  bind: value => (holds(value) ? Option.some(constant(value, type)) : Option.none()),
})

const matches =
  (pattern: RegExp) =>
  (value: unknown): boolean =>
    typeof value === 'string' && pattern.test(value)

const digits = matches(/^-?\d{1,19}$/)
const isBigint = (value: unknown): boolean =>
  digits(value) && BigInt.asIntN(64, BigInt(String(value))) === BigInt(String(value))

const isInteger =
  (bits: number) =>
  (value: unknown): boolean =>
    Number.isInteger(value) && BigInt.asIntN(bits, BigInt(Number(value))) === BigInt(Number(value))

/** As many digits as Postgres holds before the point, and after it. */
const isNumeric = matches(/^(?:-?\d{1,131072}(?:\.\d{1,16383})?|NaN|-?Infinity)$/)
const isUuid = matches(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i)

const isTime = matches(/^(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?|24:00:00)$/)

const moment = /^(\d{4,6})-(\d\d)-(\d\d)(?: ([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?)?( BC)?$/

/** Whether `value` is a day Postgres holds, with a time of day where `timed`, or an end of time. */
const isMoment =
  (timed: boolean) =>
  (value: unknown): boolean => {
    if (value === 'infinity' || value === '-infinity') return true
    const [, year, month, day, hour, era] = (typeof value === 'string' && moment.exec(value)) || []
    if (year === undefined || (hour !== undefined) !== timed) return false
    // The first day Postgres holds is in 4714 BC, and the last timestamp in 294276.
    if (Number(year) < 1 || Number(year) > (era !== undefined ? 4713 : 294_276)) return false
    const at = new Date(0)
    // The year before 1 AD is 1 BC, which `Date` counts as 0.
    at.setUTCFullYear(
      era !== undefined ? 1 - Number(year) : Number(year),
      Number(month) - 1,
      Number(day),
    )
    return at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day)
  }

/**
 * A date or time as text, by the words a term reads one with: ISO, to the
 * microsecond, a year before Christ and the ends of time included, whatever the
 * session's `DateStyle`.
 */
const written = (at: SQL): SQL => {
  const { before, after } = Option.getOrThrow(
    readsAs('postgres', { sql: 'timestamp', kind: 'scalar', gives: 'string' }, Schema.String),
  )
  return sql`${sql.raw(before)}${at}${sql.raw(after)}`
}

/** A float by its bits: its text drops digits under a low `extra_float_digits`. */
const float = (column: AnyColumn, type: string): KeyForm =>
  form(
    type,
    value => typeof value === 'number',
    sql`encode(float8send(cast(${column} as double precision)), 'hex')`,
    bits => {
      if (typeof bits !== 'string') return bits
      const view = new DataView(new ArrayBuffer(8))
      view.setBigUint64(0, BigInt(`0x${bits}`))
      return view.getFloat64(0)
    },
  )

/** Text sent to Postgres holds no NUL, which it refuses. */
const isText = (value: unknown): boolean => typeof value === 'string' && !value.includes('\0')

/** A key the driver reads whole, as the column's own type. */
const sameAsRead = (holds: (value: unknown) => boolean): KeyForm => ({
  select: Option.none(),
  carried: itself,
  bind: value => (holds(value) ? Option.some(sql`${value}`) : Option.none()),
})

/** What is stored in a column whose own values are something else, so that neither is read as the other. */
export class Stored extends Data.TaggedClass('Stored')<{ readonly value: unknown }> {}

/** `form` past the decoder of a column that has one: a custom type, or text holding JSON. */
const pastDecoder = (column: AnyColumn, form: KeyForm): KeyForm =>
  /Custom|Json/.test(column.columnType)
    ? {
        select: Option.orElseSome(form.select, () => sql`${nullAsSent(column, column)}`),
        carried: read => (read === null ? null : new Stored({ value: form.carried(read) })),
        bind: value => (value instanceof Stored ? form.bind(value.value) : Option.none()),
      }
    : form

const postgresForm = (column: AnyColumn): Option.Option<KeyForm> => {
  // An array names its element's type; JSON carries none, so its page ends on the row's id.
  if ('dimensions' in column && column.dimensions !== 0) return Option.none()
  if (columnKind(column) === 'Enum')
    return Option.some(
      sameAsRead(value => column.enumValues?.some(label => label === value) === true),
    )
  const type = column.getSQLType().toLowerCase()
  const zoned = /with time zone|timestamptz/.test(type)
  switch (type.replace(/[ (].*$/, '')) {
    case 'smallint':
    case 'smallserial':
      return Option.some(sameAsRead(isInteger(16)))
    case 'integer':
    case 'int4':
    case 'serial':
      return Option.some(sameAsRead(isInteger(32)))
    case 'bigint':
    case 'int8':
    case 'bigserial':
      return Option.some(form('bigint', isBigint, sql`cast(${column} as text)`))
    case 'numeric':
    case 'decimal':
      return Option.some(form('numeric', isNumeric, sql`cast(${column} as text)`))
    case 'real':
      return Option.some(float(column, 'real'))
    case 'double':
    case 'float8':
      return Option.some(float(column, 'double precision'))
    case 'boolean':
      return Option.some(sameAsRead(value => typeof value === 'boolean'))
    case 'uuid':
      return Option.some(sameAsRead(isUuid))
    case 'date':
      return Option.some(form('date', isMoment(false), written(sql`${column}`)))
    case 'timestamp':
    case 'timestamptz': {
      const plain = form('timestamp', isMoment(true), written(sql`${column}`))
      if (!zoned) return Option.some(plain)
      // At UTC, so that the session's `TimeZone` writes no offset of its own.
      return Option.some({
        ...plain,
        select: Option.some(written(sql`${column} at time zone 'UTC'`)),
        bind: value => Option.map(plain.bind(value), at => sql`(${at} at time zone 'UTC')`),
      })
    }
    case 'time':
      return zoned ? Option.none() : Option.some(sameAsRead(isTime))
    case 'text':
    case 'varchar':
    case 'char':
      return Option.some(sameAsRead(isText))
    default:
      return Option.none()
  }
}

/**
 * SQLite's numbers as they are stored, whatever the column's mode makes of
 * them. An integer past what a number holds is read as its digits, since D1
 * rounds it and Node's driver throws; an infinity by its name, since D1 reads
 * and binds it as null. So no cursor holds such an integer as a number: one
 * that does was rounded.
 */
const sqliteNumber = (column: AnyColumn, mayRound: (value: number) => boolean): KeyForm => ({
  select: Option.some(
    sql`(case when ${column} = 9e999 then 'Infinity' when ${column} = -9e999 then '-Infinity' when typeof(${column}) = 'integer' and ${column} not between ${sql.raw(String(Number.MIN_SAFE_INTEGER))} and ${sql.raw(String(Number.MAX_SAFE_INTEGER))} then cast(${column} as text) else ${column} end)`,
  ),
  carried: read => (read === 'Infinity' || read === '-Infinity' ? Number(read) : read),
  bind: value => {
    if (value === Infinity) return Option.some(sql.raw('9e999'))
    if (value === -Infinity) return Option.some(sql.raw('-9e999'))
    if (typeof value === 'number')
      return mayRound(value) ? Option.none() : Option.some(sql`${value}`)
    return isBigint(value) ? Option.some(sql`cast(${value} as integer)`) : Option.none()
  },
})

/** Whether SQLite would hold `value` as an integer in a column that is no REAL, and a number not exactly. */
const roundedInteger = (value: number): boolean =>
  Number.isNaN(value) || (Math.abs(value) > Number.MAX_SAFE_INTEGER && Math.abs(value) <= 2 ** 63)

const sqliteForm = (column: AnyColumn): Option.Option<KeyForm> => {
  const type = column.getSQLType().toLowerCase()
  if (/^(?:integer|numeric)\b/.test(type)) return Option.some(sqliteNumber(column, roundedInteger))
  if (/^real\b/.test(type)) return Option.some(sqliteNumber(column, Number.isNaN))
  return type.startsWith('text')
    ? Option.some(sameAsRead(value => typeof value === 'string'))
    : Option.none()
}

/**
 * What a column stores, whole, as text compared by code point: what tells whether a row still
 * holds what was read of it. A driver's value may be of two that are stored (a `json` spaced
 * another way, a bigint past what a number holds) and a column's own `=` may find two equal (a
 * letter's case under NOCASE), or be none (`json`). Null where a Postgres column is null.
 */
export const storedText = (column: AnyColumn): SQL =>
  isPostgresColumn(column)
    ? sql`(cast(${column} as text) collate "C")`
    : // `quote` writes a real to its last digit and tells it from text, but ends text at a NUL.
      sql`(case when typeof(${column}) = 'text' then 't' || ${column} else quote(${column}) end)`

/** Whether `column` still stores `was`, the text `storedText` read of it. */
export const stillStores = (column: AnyColumn, was: unknown): SQL =>
  was === null ? sql`${storedText(column)} is null` : sql`${storedText(column)} = ${was}`

/** Postgres types with no `=`, one that asks an area or a count of points, or one of JSON's digits. */
const comparesNoValue = /^(?:jsonb?|point|polygon|path|circle|box|xml)\b/i

/**
 * Whether what `column` holds is told from another value only as it is read: SQL has no equality
 * for it that finds the value a client was sent. JSON is one: the order of its keys, its spaces and
 * the digits of a number past what a number holds are not of the value.
 */
export const isComparedAsRead = (column: AnyColumn): boolean =>
  isPostgresColumn(column)
    ? comparesNoValue.test(column.getSQLType())
    : columnKind(column) === 'Json'

/** The form of a column's key, or none for a type this package knows nothing of, which is carried as it is read. */
export const keyForm = (column: AnyColumn): Option.Option<KeyForm> =>
  Option.map(isPostgresColumn(column) ? postgresForm(column) : sqliteForm(column), form =>
    pastDecoder(column, form),
  )

/**
 * Whether `id`, a row's id as text, is one `column` can hold: a cursor that
 * names a row comes from outside too, and Postgres fails over text that is no
 * uuid or number. A column that decodes its ids is asked with whatever is sent.
 */
export const canHoldId = (column: AnyColumn, id: string): boolean => {
  if (!isPostgresColumn(column)) return true
  switch (column.columnType) {
    case 'PgUUID':
      return isUuid(id)
    case 'PgInteger':
    case 'PgSerial':
      return digits(id) && isInteger(32)(Number(id))
    case 'PgSmallInt':
    case 'PgSmallSerial':
      return digits(id) && isInteger(16)(Number(id))
    case 'PgBigInt53':
    case 'PgBigInt64':
    case 'PgBigSerial53':
    case 'PgBigSerial64':
      return isBigint(id)
    default:
      return isText(id)
  }
}
