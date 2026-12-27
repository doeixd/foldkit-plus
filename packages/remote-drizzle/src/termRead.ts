/**
 * What a term of a rule reads a column as: the value the server sends of it, so
 * that a rule makes of a row in SQL what the evaluator makes of the row sent. A
 * column whose own comparison is another is read as that value (`termRead`), one
 * nothing repairs is refused by name, and a comparison with a value the column
 * can hold is asked of the column itself, which an index serves (`bareTest`).
 */
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Array as Arr, Data, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { SchemaShape } from 'foldkit-entity'
import { columnFit, readsAs, type SqlColumnType } from '@doeixd/metakit/sql/writer'
import { isPostgresColumn } from './dialect.js'
import { keyForm } from './keyForm.js'

const isEnum = (column: AnyColumn): boolean => column.columnType.startsWith('PgEnum')

/** What the driver gives of a column's values, by `typeof`: none where Drizzle does not say. */
const givenBy = (column: AnyColumn): Option.Option<string> =>
  Option.filter(
    Arr.head(String(column.dataType).split(' ')),
    gives => gives !== '' && gives !== 'custom',
  )

const isArray = (column: AnyColumn): boolean =>
  'dimensions' in column && Number(column.dimensions) > 0

/**
 * A column's declared type, as MetaKit's table of them asks for it. Drizzle says
 * of an array column what it says of one element, and its `dimensions`.
 */
const typeOf = (column: AnyColumn): SqlColumnType => {
  const element = {
    sql: column.getSQLType(),
    kind: isEnum(column) ? ('enum' as const) : ('scalar' as const),
    gives: Option.getOrUndefined(givenBy(column)),
  }
  return isArray(column) ? { kind: 'array', of: element } : element
}

/** Whether Drizzle gives a `Date` of the column, which is sent as the text `toISOString` writes. */
const givesDate = (column: AnyColumn): boolean => String(column.dataType).startsWith('object date')

/** What the binding says a field holds as it is sent; else what its driver gives of the column. */
const sentAs = (column: AnyColumn, given: Option.Option<Schema.Top>): Schema.Top =>
  Option.getOrElse(Option.map(given, Schema.toEncoded), () =>
    Match.value(isArray(column) ? undefined : Option.getOrUndefined(givenBy(column))).pipe(
      Match.when('number', () => Schema.Finite),
      Match.when('boolean', () => Schema.Boolean),
      Match.when(
        gives => gives === 'string' || givesDate(column),
        () => Schema.String,
      ),
      Match.orElse(() => Schema.Unknown),
    ),
  )

const isSentAsText = (sent: Schema.Top): boolean =>
  SchemaShape.present(sent.ast).every(SchemaShape.isText)

/**
 * A column of dates as the text sent of one: ISO at UTC, to the millisecond.
 * It is `toISOString`'s for the years 1 to 9999. Drizzle itself gives another moment of a
 * `timestamp` before the year 100, or of `infinity`: a column that holds those is read as text.
 */
const isoText = (column: AnyColumn, read: AnyColumn | SQL): SQL => {
  if (isPostgresColumn(column)) {
    const type = column.getSQLType()
    const at = type.includes('with time zone')
      ? sql`cast(${read} as timestamptz) at time zone 'UTC'`
      : sql`cast(${read} as timestamp)`
    return sql`to_char(${at}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
  }
  const ms = sqliteMillis(column, read)
  const rest = sql`((${ms} % 1000 + 1000) % 1000)`
  return sql`(strftime('%Y-%m-%dT%H:%M:%S', (${ms} - ${rest}) / 1000, 'unixepoch') || printf('.%03dZ', ${rest}))`
}

/** Whether a SQLite column of dates counts milliseconds, or seconds. */
const countsMillis = (column: AnyColumn): boolean =>
  'mode' in column && column.mode === 'timestamp_ms'

const sqliteMillis = (column: AnyColumn, read: AnyColumn | SQL): SQL =>
  countsMillis(column) ? sql`${read}` : sql`(${read} * 1000)`

/** Whether `column` holds one JSON value, whose own null a driver gives as it gives SQL's. */
const holdsJson = (column: AnyColumn): boolean =>
  !isArray(column) &&
  (column.dataType === 'object json' ||
    (isPostgresColumn(column) && /^jsonb?$/i.test(column.getSQLType())))

/**
 * `read`, what is read of `column`, null exactly where the value sent of it is. A JSON column holds
 * nothing in two ways, SQL's null and the JSON text `null`, and a reader of the row is given null for
 * both; any other column is its own value. SQLite's JSON is text, compared and not parsed: one row
 * whose text is no JSON would fail every other the statement asks of.
 */
export const nullAsSent = (column: AnyColumn, read: AnyColumn | SQL): AnyColumn | SQL => {
  if (!holdsJson(column)) return read
  if (!isPostgresColumn(column))
    return sql`(case when trim(cast(${read} as text), char(9, 10, 13, 32)) <> 'null' then ${read} end)`
  const typeOf = sql.raw(`${column.getSQLType().toLowerCase()}_typeof`)
  return sql`(case when ${typeOf}(${read}) <> 'null' then ${read} end)`
}

/** What a term reads a column as, or why no term may. */
export type TermRead = Data.TaggedEnum<{
  /** The column itself. */
  Column: {}
  /** The value sent, worked out of the column. */
  Sent: { readonly of: (read: AnyColumn | SQL) => SQL }
  Refused: { readonly why: string; readonly fix: string }
}>
export const TermRead = Data.taggedEnum<TermRead>()

const refusedDate = TermRead.Refused({
  why: 'is read as a Date, and its Schema says it is sent as something else',
  fix: 'declare the field Schema.DateFromString, which is sent as text',
})
const refusedZoned = TermRead.Refused({
  why: 'is compared as an instant and sent as text of the session’s time zone, so a server and a live client would judge one row two ways',
  fix: "give the column mode: 'date' and the field Schema.DateFromString, or store UTC in a timestamp without a time zone",
})

const isZoned = (column: AnyColumn): boolean =>
  isPostgresColumn(column) && /^timestamp.*with time zone|^timestamptz/i.test(column.getSQLType())

/** Whether a field declared `given` reads a number of `column`. */
export const readsNumber = (column: AnyColumn, given: Option.Option<Schema.Top>): boolean =>
  SchemaShape.present(sentAs(column, given).ast).every(SchemaAST.isNumber)

/** What was worked out for a column, by the Schema it was asked under. */
const known = new WeakMap<AnyColumn, Map<Schema.Top | 'None', TermRead>>()

/** What a term over a field declared `given` reads `column` as. */
export const termRead = (column: AnyColumn, given: Option.Option<Schema.Top>): TermRead => {
  const reads = known.get(column) ?? new Map()
  known.set(column, reads)
  const under = Option.getOrElse(given, () => 'None' as const)
  const read = reads.get(under) ?? readOf(column, given)
  reads.set(under, read)
  return read
}

const readOf = (column: AnyColumn, given: Option.Option<Schema.Top>): TermRead => {
  const sent = sentAs(column, given)
  if (givesDate(column)) {
    return isSentAsText(sent) ? TermRead.Sent({ of: read => isoText(column, read) }) : refusedDate
  }
  if (isZoned(column) && isSentAsText(sent)) return refusedZoned
  const dialect = isPostgresColumn(column) ? 'postgres' : 'sqlite'
  const type = typeOf(column)
  const as = readsAs(dialect, type, sent)
  const uses = Option.isSome(as) ? (['read'] as const) : (['read', 'compare', 'compute'] as const)
  for (const use of uses) {
    const fit = columnFit(dialect, type, sent, use)
    if (fit._tag === 'Misfit') return TermRead.Refused({ why: fit.why, fix: fit.fix })
  }
  return Option.match(as, {
    onNone: () =>
      holdsJson(column)
        ? TermRead.Sent({ of: read => sql`${nullAsSent(column, read)}` })
        : TermRead.Column(),
    onSome: ({ before, after }) =>
      TermRead.Sent({
        of: read => sql`${sql.raw(before)}${read}${sql.raw(after)}`,
      }),
  })
}

/**
 * Whether `column`, computed with as another value, compares and orders its
 * numbers as they are sent: a whole number in a `double precision` is right in a
 * comparison and wrong only past 2^53 in a sum. An index then serves it.
 */
export const comparesItself = (column: AnyColumn, given: Option.Option<Schema.Top>): boolean => {
  const dialect = isPostgresColumn(column) ? 'postgres' : 'sqlite'
  return (
    readsNumber(column, given) &&
    TermRead.$is('Sent')(termRead(column, given)) &&
    columnFit(dialect, typeOf(column), sentAs(column, given), 'compare')._tag === 'Holds'
  )
}

/**
 * Why rows may not be ordered by the text of `column` under a collation said for
 * it: the client places a live row by that text. An order with no collation is
 * the database's own, which nothing else judges.
 */
export const orderRefused = (
  column: AnyColumn,
  given: Option.Option<Schema.Top>,
): Option.Option<Extract<TermRead, { readonly _tag: 'Refused' }>> => {
  const read = termRead(column, given)
  return TermRead.$is('Refused')(read) ? Option.some(read) : Option.none()
}

/**
 * The text `column` is ordered by where its own order is another: a `numeric`
 * sent as text, whose "10" is before "9", and a time that carries its zone. A
 * day, a moment or a uuid sorts as its text does, and is left its index.
 */
export const orderedAs = (
  column: AnyColumn,
  given: Option.Option<Schema.Top>,
): Option.Option<SQL> => {
  const read = termRead(column, given)
  return TermRead.$is('Sent')(read) &&
    isSentAsText(sentAs(column, given)) &&
    /^(?:numeric|decimal|timetz|time(?: ?\(\d\))? with time zone)/i.test(column.getSQLType())
    ? Option.some(read.of(column))
    : Option.none()
}

/** What the driver gave of `column`, as it is sent: the text a `Date` is on the wire, which is what a rule compares. */
export const sentValue = (
  column: AnyColumn,
  given: Option.Option<Schema.Top>,
  read: unknown,
): unknown => (read instanceof Date && isSentAsText(sentAs(column, given)) ? read.toJSON() : read)

/** A value as it is sent, as the driver of `column` takes one to store: a `Date` of a column of dates. */
export const taken = (column: AnyColumn, value: unknown): unknown =>
  typeof value === 'string' && givesDate(column) ? new Date(value) : value

/**
 * Text computed in the form it is sent in as `column` stores it, for a write
 * that sets the column by it: the way back of `termRead`.
 */
export const storing = (column: AnyColumn, given: Option.Option<Schema.Top>, text: SQL): SQL => {
  if (readsNumber(column, given) || !TermRead.$is('Sent')(termRead(column, given))) return text
  if (holdsJson(column)) return text
  if (isPostgresColumn(column)) return sql`cast(${text} as ${sql.raw(column.getSQLType())})`
  if (!givesDate(column)) return text
  const seconds = sql`cast(strftime('%s', ${text}) as integer)`
  return countsMillis(column)
    ? sql`(${seconds} * 1000 + cast(substr(${text}, 21, 3) as integer))`
    : seconds
}

/** A comparison of a column with a value. */
export type Compared = '=' | '<' | '<=' | '>' | '>='

/** The values of a column that are sent as one value: it alone, or those from it to before `next`. */
interface Held {
  readonly from: SQL
  readonly next: Option.Option<SQL>
}

/** A moment as Postgres reads one: a year in four digits or more, with no sign, and 1 BC for the year 0. */
const postgresMoment = (ms: number): string => {
  const [, year = '', rest = ''] = /^([+-]?\d+)(-.*)$/.exec(new Date(ms).toISOString()) ?? []
  const era = Number(year) < 1
  const written = String(era ? 1 - Number(year) : Number(year)).padStart(4, '0')
  return `${written}${rest}${era ? ' BC' : ''}`
}

const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

/** The moments sent as `value`, where it is as `toISOString` writes one: a whole millisecond. */
const momentsOf = (column: AnyColumn, value: string): Option.Option<Held> => {
  const at = iso.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(at) || new Date(at).toISOString() !== value) return Option.none()
  if (!isPostgresColumn(column)) {
    // Seconds are whole, so a moment within one is of none: its text is asked instead.
    if (countsMillis(column))
      return Option.some({ from: sql`${at}`, next: Option.some(sql`${at + 1}`) })
    return at % 1000 === 0
      ? Option.some({ from: sql`${at / 1000}`, next: Option.none() })
      : Option.none()
  }
  const type = column.getSQLType()
  const moment = (ms: number): SQL => {
    const said = postgresMoment(ms)
    // A day, or a time without a zone, holds UTC's own.
    const text = type.includes('with time zone') ? said : said.replace('Z', '')
    return sql`cast(cast(${text} as text) as ${sql.raw(type.includes('with time zone') ? 'timestamptz' : 'timestamp')})`
  }
  return Option.some({ from: moment(at), next: Option.some(moment(at + 1)) })
}

/** A uuid as Postgres writes one. */
export const canonicalUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/

/**
 * The values of `column` that are sent as `value`, where they are known: text
 * that names a uuid or a moment in the one form it is sent in, or one of an
 * enum's own labels. A bare comparison of any other text would raise in
 * Postgres, or find a value that is sent as another text.
 */
const heldAs = (column: AnyColumn, value: unknown): Option.Option<Held> => {
  if (typeof value !== 'string') return Option.none()
  if (givesDate(column)) return momentsOf(column, value)
  if (!isPostgresColumn(column)) return Option.none()
  const one = isEnum(column) || (column.columnType === 'PgUUID' && canonicalUuid.test(value))
  return one
    ? Option.map(
        Option.flatMap(keyForm(column), form => form.bind(value)),
        from => ({ from, next: Option.none() }),
      )
    : Option.none()
}

/**
 * `column <symbol> value` asked of the column itself, where that is the answer
 * its sent text gives: an index on the column then serves. An enum is ordered by
 * its declaration and not by its labels, so only its equality is.
 */
export const bareTest = (column: AnyColumn, symbol: Compared, value: unknown): Option.Option<SQL> =>
  Option.map(
    Option.filter(heldAs(column, value), () => symbol === '=' || !isEnum(column)),
    ({ from, next }) =>
      Match.value(symbol).pipe(
        Match.when('=', () =>
          Option.match(next, {
            onNone: () => sql`${column} = ${from}`,
            onSome: end => sql`(${column} >= ${from} and ${column} < ${end})`,
          }),
        ),
        Match.when('>', () =>
          Option.match(next, {
            onNone: () => sql`${column} > ${from}`,
            onSome: end => sql`${column} >= ${end}`,
          }),
        ),
        Match.when('>=', () => sql`${column} >= ${from}`),
        Match.when('<', () => sql`${column} < ${from}`),
        Match.when('<=', () =>
          Option.match(next, {
            onNone: () => sql`${column} <= ${from}`,
            onSome: end => sql`${column} < ${end}`,
          }),
        ),
        Match.exhaustive,
      ),
  )

/**
 * What a rule over text (its length, a pattern, a list of literals) reads of a
 * value of `column`, so that it judges the text that is sent; or why it may read
 * none.
 */
export const textRead = (
  column: AnyColumn,
  value: AnyColumn | SQL,
): Result.Result<AnyColumn | SQL, string> =>
  TermRead.$match(termRead(column, Option.some(Schema.String)), {
    Column: () => Result.succeed(value),
    Sent: ({ of }) => Result.succeed(of(value)),
    Refused: ({ why }) => Result.fail(`a ${column.getSQLType()} column ${why}`),
  })
