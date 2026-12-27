/**
 * Whether a link points at a row: it holds the row's id letter for letter, as the client and the
 * evaluator read it. A column's own `=` may find two ids equal (a letter's case under NOCASE), and
 * a delete would then take another row's children, or a rule be answered by them. The column's `=`
 * is asked too, which its index serves.
 */
import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Option } from 'effect'
import { Collation } from 'foldkit-entity'
import { among } from './among.js'
import { collatedColumn } from './cursor.js'
import { isPostgresColumn } from './dialect.js'
import { canonicalUuid } from './termRead.js'

const byLetter = (column: AnyColumn, read?: SQL) => collatedColumn(column, Collation.binary, read)

/** What `column` holds, compared and grouped by code point: itself where it has no collation. */
export const letters = (column: AnyColumn): SQL =>
  Option.match(byLetter(column), { onNone: () => sql`${column}`, onSome: ({ key }) => key })

/**
 * `held` as Postgres is to weigh it. It takes a second equality of one link to drop most of the rows
 * the first left, though it drops none in a column that folds nothing, and then plans a join as if one
 * row came of it. A test for null it takes to drop next to none.
 */
const same = (link: AnyColumn, held: SQL): SQL =>
  isPostgresColumn(link) ? sql`(case when ${held} then 1 end) is not null` : held

/** The `id` of a select of ids for `link`, by letter. */
const letterOf = (link: AnyColumn): SQL =>
  Option.match(byLetter(link, sql`id`), { onNone: () => sql`id`, onSome: ({ key }) => key })

/** Whether `link` holds `id`: a value, or an id column of another table. */
export const pointsAt = (link: AnyColumn, id: AnyColumn | SQL | string | null): SQL =>
  Option.match(byLetter(link), {
    onNone: () => eq(link, id),
    onSome: ({ key, value }) =>
      sql`(${eq(link, id)} and ${same(link, sql`${key} = ${id === null ? id : value(id)}`)})`,
  })

/** Whether `link` holds one of `ids`: a condition each, so for a few. */
export const pointsAny = (link: AnyColumn, ids: ReadonlyArray<unknown>): SQL =>
  sql`(${sql.join([sql`1 = 0`, ...ids.map(id => pointsAt(link, String(id)))], sql` or `)})`

/**
 * Whether `link` holds one of `ids`, a select of one column named `id`. The ids are said by letter
 * too: Postgres may first drop those it finds equal, and "A" would go for "a".
 */
export const pointsAmong = (link: AnyColumn, ids: SQL): SQL =>
  Option.match(byLetter(link), {
    onNone: () => sql`${link} in (${ids})`,
    onSome: ({ key }) =>
      sql`(${link}, ${key}) in (select id, ${letterOf(link)} from (${ids}) as pointed)`,
  })

/** Whether `column` holds one of `ids` letter for letter, however many they are. */
export const amongRows = (column: AnyColumn, ids: ReadonlyArray<unknown>): SQL =>
  Option.match(byLetter(column), {
    onNone: () => among(column, ids),
    onSome: exact => sql`(${among(column, ids)} and ${among(column, ids, exact)})`,
  })

/**
 * Whether `column` holds `id` as given, and not as another spelling of what it is read as: a
 * number through a double for a column read as one, whole for a bigint column read as a bigint or
 * text, and a uuid in small letters.
 */
export const exactId = (column: AnyColumn, id: string): boolean => {
  if (column.columnType === 'PgUUID') return canonicalUuid.test(id)
  const [kind = '', size = ''] = String(column.dataType).split(' ')
  if (kind === 'number') return Number.isFinite(Number(id)) && String(Number(id)) === id
  return !size.startsWith('int') || /^(?:0|-?[1-9]\d*)$/.test(id)
}

/**
 * Whether a row is the one whose id is sent as `id`, `column` being its table's id. A column may find
 * it by another spelling (a case folded, a uuid in capitals, "05" for 5), and a write would then
 * answer for a row under an id the client holds no such row by. A table may also hold two ids its
 * column finds equal, where another index than the column's keeps them apart (`primary key (id collate
 * binary)`): one is not the other.
 */
export const isRow = (column: AnyColumn, id: string): SQL =>
  exactId(column, id) ? pointsAt(column, id) : sql`1 = 0`
