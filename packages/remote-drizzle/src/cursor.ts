/**
 * Keyset (cursor) pagination over Drizzle.
 *
 * Adapted from fate's Drizzle integration (MIT, Copyright (c) 2025 Nakazawa
 * Tech); see `THIRD_PARTY_NOTICES.md`.
 *
 * The cursor is opaque and is the row's identity: the executor re-reads the
 * ordering columns for that row and builds the predicate from those values, so
 * the wire cursor stays a string regardless of the ordered column types.
 *
 * Where nulls go is said on every term, and the `ORDER BY` says it too
 * (`NULLS FIRST`/`NULLS LAST`): left unsaid, SQLite puts them first ascending
 * and Postgres last, so the keyset predicate, which has to know, would match
 * one of them only. The default is Postgres's (ASC: nulls last, DESC: nulls
 * first). A null cursor value pages by `IS NULL`, never `col > NULL`. A column
 * declared not null has no nulls to place, and its term says nothing: SQLite
 * sorts the last term of an order whose terms place nulls against its own
 * default, index or not, so a page ordered by `…, id` sorted its ties.
 */
import {
  Column,
  and,
  eq,
  gt,
  gte,
  is,
  isNotNull,
  isNull,
  isSQLWrapper,
  lt,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm'
import { Data, Match, Option } from 'effect'
import { Collation } from 'foldkit-entity'
import { columnKind, decodes } from './columnKind.js'
import { isPostgresColumn } from './dialect.js'
import { keyForm, Stored, type KeyForm } from './keyForm.js'
import { nullAsSent } from './nullAsSent.js'

export interface OrderTerm {
  /**
   * What rows are ordered by: a column, or an expression over the row (a call
   * a body orders by), which is selected beside the row so a cursor holds its
   * value.
   */
  readonly key: AnyColumn | SQL
  readonly direction: 'asc' | 'desc'
  /** Where rows without a value go; last ascending and first descending when unsaid. */
  readonly nulls?: 'first' | 'last' | undefined
  /**
   * How a column's text compares; the database's own when unsaid. An
   * expression says its collation in its own SQL, which knows its dialect.
   */
  readonly collation?: Collation | undefined
}

/**
 * An order term as a page is read by it. `apart` says the key is the row's id, and that two ids the
 * column finds equal ("a" and "A" under a collation that folds case) are then told apart by letter:
 * without it neither comes after the other, and a page that ends on one passes over the other. The
 * letters are the id's own, so a cursor carries the id once.
 */
interface PlacedTerm extends OrderTerm {
  readonly apart?: boolean | undefined
}

/** `terms` as a page of the table whose id is `id` is read by them. One whose id is in it by letter already is as it was. */
export const placedBy = (
  terms: ReadonlyArray<OrderTerm>,
  id: AnyColumn,
): ReadonlyArray<PlacedTerm> =>
  terms.some(term => term.key === id && term.collation?._tag === 'Binary')
    ? terms
    : terms.map(term => (term.key === id ? { ...term, apart: true } : term))

/** What tells apart the rows `term` finds equal: none where it finds none, a number or a uuid. */
const lettersOf = (
  term: PlacedTerm,
): Option.Option<{ readonly key: SQL; readonly value: (value: unknown) => unknown }> =>
  term.apart === true && is(term.key, Column) && columnKind(term.key) !== 'Value'
    ? byLetter(term.key)
    : Option.none()

/** Whether a term puts rows without a value after every row with one, in its own direction. */
const nullsLast = (term: OrderTerm): boolean =>
  (term.nulls ?? (term.direction === 'asc' ? 'last' : 'first')) === 'last'

/** A value as `column` stores it; SQL is as it is. */
const encodedBy =
  (column: AnyColumn) =>
  (value: unknown): SQLWrapper =>
    isSQLWrapper(value) ? value : sql.param(value, column)

/**
 * A value as the text `column` holds of it. What was sent is that text ("5" is no `money`, which holds
 * "$5.00"), unless a `fromDriver` made something else of it: then it is what the type writes of it.
 */
const textOf =
  (column: AnyColumn) =>
  (value: unknown): SQL =>
    decodes(column)
      ? sql`cast(cast(${encodedBy(column)(value)} as ${sql.raw(column.getSQLType())}) as text)`
      : sql`cast(${encodedBy(column)(value)} as text)`

/**
 * A column's values letter for letter, as the client and memory tell ids apart, and an id made
 * comparable to them; none where the column's own `=` does so. `read` is what is read of the column.
 */
export const byLetter = (column: AnyColumn, read: AnyColumn | SQL = column) =>
  columnKind(column) === 'Spelled'
    ? Option.some({ key: sql`cast(${read} as text) collate "C"`, value: textOf(column) })
    : collatedColumn(column, Collation.binary, read)

/**
 * The column under the term's collation, and a cursor value made comparable to
 * it, encoded as the column stores it; none when the column compares as it is
 * (no collation, or `binary` on a Postgres column that keeps every two texts
 * apart, a `uuid` say, which takes no collation and orders by bytes already).
 * Folding ASCII on Postgres lowers both sides; every other collation is said on
 * the column alone, which SQL applies to the comparison.
 */
export const collatedColumn = (
  column: AnyColumn,
  collation: Collation | undefined,
  /** What is read of it where that is not the column itself. */
  read: AnyColumn | SQL = column,
): Option.Option<{ readonly key: SQL; readonly value: (value: unknown) => unknown }> => {
  if (collation === undefined) return Option.none()
  const postgres = isPostgresColumn(column)
  const kind = columnKind(column)
  const collates = !postgres || (kind !== 'Value' && kind !== 'Spelled' && kind !== 'Json')
  const text = kind === 'Enum' || kind === 'Unknown' ? sql`cast(${read} as text)` : sql`${read}`
  const plain = kind === 'Unknown' ? textOf(column) : encodedBy(column)
  return Match.value(collation).pipe(
    Match.tagsExhaustive({
      Binary: () =>
        !postgres
          ? Option.some({ key: sql`${read} collate binary`, value: plain })
          : collates
            ? Option.some({ key: sql`${text} collate "C"`, value: plain })
            : Option.none(),
      // Folded under "C" on both sides: Postgres's `lower` follows the collation
      // of what it folds, and under a UTF-8 one folds `É` too, which the
      // evaluator and SQLite's NOCASE leave alone. A column that is not text has
      // no case to fold, and Postgres refuses `lower` of one.
      AsciiFold: () =>
        !postgres
          ? Option.some({ key: sql`${read} collate nocase`, value: plain })
          : collates
            ? Option.some({
                key: sql`lower(${text} collate "C")`,
                value: (value: unknown) => sql`lower(${plain(value)} collate "C")`,
              })
            : Option.none(),
      // The compiler refuses a locale on SQLite, which has none.
      Locale: ({ locale }) =>
        Option.some({ key: sql`${text} collate ${sql.identifier(locale)}`, value: plain }),
    }),
  )
}

/** Text worked out of a column, and a value beside it, under `collation`: compared by code point, folded or not. */
export const collatedText = (
  text: SQL,
  collation: Extract<Collation, { readonly _tag: 'Binary' | 'AsciiFold' }>,
  postgres: boolean,
): SQL =>
  Match.value(collation).pipe(
    Match.tagsExhaustive({
      Binary: () => (postgres ? sql`${text} collate "C"` : sql`${text} collate binary`),
      AsciiFold: () => (postgres ? sql`lower(${text} collate "C")` : sql`${text} collate nocase`),
    }),
  )

/** What a term orders by: a JSON column's own null is among the nulls, as the reader of the row is given it. */
const readOf = ({ key }: OrderTerm): AnyColumn | SQL =>
  is(key, Column) ? nullAsSent(key, key) : key

/** Whether a term may find no value: a column declared not null has none, unless it holds JSON. */
const mayBeNull = ({ key }: OrderTerm): boolean =>
  !(is(key, Column) && key.notNull && columnKind(key) !== 'Json')

/** A term's column under its collation, as `collatedColumn` makes it; an expression as it is. */
const collated = (term: OrderTerm) => {
  if (is(term.key, Column)) return collatedColumn(term.key, term.collation, readOf(term))
  if (term.collation !== undefined) {
    throw new Error(
      '[foldkit-remote-drizzle] an expression order term says its collation in its own SQL, not beside it',
    )
  }
  return Option.none()
}

/**
 * The order a client asked for, as order terms. `sort` names one of the orders
 * the server offers, never a column: `columns` is the server's say in what each
 * name means. A name it does not offer, or no sort at all, is no terms, which a
 * query orders by id.
 */
export const sortTerms = (
  sort: { readonly by: string; readonly direction: 'asc' | 'desc' } | null | undefined,
  columns: Readonly<Record<string, AnyColumn>>,
): readonly OrderTerm[] => {
  if (sort === null || sort === undefined || !Object.hasOwn(columns, sort.by)) return []
  return [{ key: columns[sort.by]!, direction: sort.direction }]
}

export type Traversal = 'forward' | 'backward'

/** How a term's key is carried: a column by its type, an expression as it is read. */
const formOf = (term: OrderTerm): Option.Option<KeyForm> =>
  is(term.key, Column) ? keyForm(term.key) : Option.none()

/** A key's value as its column compares it; one it is not carried as is the column's own to encode. */
const comparable = (term: OrderTerm, value: unknown): unknown =>
  Option.getOrElse(
    Option.flatMap(formOf(term), form => form.bind(value)),
    () => value,
  )

/** `operator` over a term's key and a value: a column's value bound by its codec, an expression's as it is. */
const keyed = (operator: typeof eq, term: OrderTerm, value: unknown): SQL => {
  const { key } = term
  if (!is(key, Column)) return operator(key, value)
  const read = readOf(term)
  return is(read, Column)
    ? operator(read, value)
    : operator(read, isSQLWrapper(value) ? value : sql.param(value, key))
}

/** Equality under the term's collation, a null cursor value as `IS NULL`, not `= NULL`. */
const cursorEquality = (term: PlacedTerm, value: unknown): SQL => {
  if (value === null) return isNull(readOf(term))
  const held = comparable(term, value)
  const equal = Option.match(collated(term), {
    onNone: () => keyed(eq, term, held),
    onSome: ({ key, value: folded }) => eq(key, folded(held)),
  })
  return Option.match(lettersOf(term), {
    onNone: () => equal,
    onSome: ({ key, value: letters }) => and(equal, eq(key, letters(held)))!,
  })
}

/**
 * Rows after (forward) or before (backward) the cursor on one column, nulls
 * where the term puts them. `false` means no row qualifies: nothing follows a
 * null cursor when nulls are last, and nothing precedes one when they are
 * first. A column declared not null has none, as in `orderByTerms`: asked for
 * them all the same, Postgres reads every row before the cursor.
 */
const cursorCompare = (term: PlacedTerm, value: unknown, traversal: Traversal): SQL => {
  const forward = traversal === 'forward'
  const last = nullsLast(term)
  // After the cursor, forward; before it, backward.
  if (value === null) return forward === last ? sql`false` : isNotNull(readOf(term))
  const after = (term.direction === 'asc') === forward
  const held = comparable(term, value)
  const compared = (operator: typeof eq) =>
    Option.match(collated(term), {
      onNone: () => keyed(operator, term, held),
      onSome: ({ key, value: folded }) => operator(key, folded(held)),
    })
  const [past, from] = after ? [gt, gte] : [lt, lte]
  const beyond = Option.match(lettersOf(term), {
    onNone: () => compared(past),
    // At the cursor's key or past it first, which an index finds the place of; an `or` alone it does not.
    onSome: ({ key, value: letters }) =>
      and(compared(from), or(compared(past), past(key, letters(held))))!,
  })
  return forward === last && mayBeNull(term) ? or(beyond, isNull(readOf(term)))! : beyond
}

/**
 * `(a CMP A) OR (a = A AND b CMP B) OR ...` — the lexicographic predicate that
 * keeps a page contiguous under a multi-column order. `forward` selects rows
 * after the cursor; `backward` before it.
 */
export function keysetWhere(
  terms: readonly [PlacedTerm, ...PlacedTerm[]],
  values: readonly unknown[],
  traversal: Traversal,
): SQL
export function keysetWhere(
  terms: readonly PlacedTerm[],
  values: readonly unknown[],
  traversal: Traversal,
): SQL | undefined
export function keysetWhere(
  terms: readonly PlacedTerm[],
  values: readonly unknown[],
  traversal: Traversal,
): SQL | undefined {
  if (terms.length === 0) return undefined
  const branches = terms.map((term, index) => {
    const equalities = terms
      .slice(0, index)
      .map((previous, previousIndex) => cursorEquality(previous, values[previousIndex]))
    const branch = cursorCompare(term, values[index], traversal)
    return equalities.length === 0 ? branch : and(...equalities, branch)!
  })
  return branches.length === 1 ? branches[0] : or(...branches)
}

/**
 * The `ORDER BY` for a traversal, nulls placed as the term says: backward
 * reverses each term, its nulls with it.
 */
export const orderByTerms = (
  terms: readonly PlacedTerm[],
  traversal: Traversal,
): ReadonlyArray<SQL> =>
  terms.flatMap(term => {
    const forward = traversal === 'forward'
    const ascending = (term.direction === 'asc') === forward
    const last = nullsLast(term) === forward
    const key = Option.match(collated(term), {
      onNone: () => sql`${readOf(term)}`,
      onSome: ({ key }) => key,
    })
    const direction = ascending ? sql`asc` : sql`desc`
    const placed = mayBeNull(term)
      ? sql`${key} ${direction} ${last ? sql`nulls last` : sql`nulls first`}`
      : sql`${key} ${direction}`
    return [placed, ...Option.toArray(lettersOf(term)).map(({ key }) => sql`${key} ${direction}`)]
  })

/**
 * The name each term's key is read under: one a `base` column already
 * selected, or an alias of its own (`key0`, `key1`, …). A column held once is
 * selected once, so the id tie-break does not list `id` a second time. One
 * whose value the driver reads less of is selected in a form of its own.
 */
const keyNames = (
  terms: readonly OrderTerm[],
  base: Readonly<Record<string, AnyColumn | SQL>>,
): ReadonlyArray<readonly [name: string, key: AnyColumn | SQL]> => {
  const held: Array<readonly [string, AnyColumn | SQL]> = Object.entries(base)
  return terms.map((term, index) => {
    const exact = Option.flatMap(formOf(term), ({ select }) => select)
    if (Option.isSome(exact)) {
      const first = terms.findIndex(({ key }) => key === term.key)
      return [`key${first}`, exact.value]
    }
    const same = held.find(([, key]) => key === term.key)
    if (same !== undefined) return same
    const named = [`key${index}`, term.key] as const
    held.push(named)
    return named
  })
}

/**
 * `base` and each term's key under an alias of its own, to select beside a
 * row: an expression has no name, and two columns may share one. A key
 * already in `base`, or in an earlier term, is not selected again. `keysOf`
 * reads them back, given the same `base`.
 */
export const cursorSelection = (
  terms: readonly OrderTerm[],
  base: Readonly<Record<string, AnyColumn | SQL>> = {},
): Record<string, AnyColumn | SQL> => ({ ...base, ...Object.fromEntries(keyNames(terms, base)) })

/** The values a row selected with `cursorSelection` holds, in the terms' order. */
export const keysOf = (
  terms: readonly OrderTerm[],
  row: Readonly<Record<string, unknown>>,
  base: Readonly<Record<string, AnyColumn | SQL>> = {},
): ReadonlyArray<unknown> =>
  keyNames(terms, base).map(([name], index) =>
    Option.match(formOf(terms[index]!), {
      onNone: () => row[name],
      onSome: ({ carried }) => carried(row[name]),
    }),
  )

/** What marks a cursor holding key values, apart from an id from before them. */
const KEYED = 'k:'

/** The numbers JSON writes as `null`, by the name `Number` reads back. */
const nonFinite = new Set(['Infinity', '-Infinity', 'NaN'])

/**
 * One key value as JSON keeps it: a date, a bigint and a number JSON has no
 * word for (which it writes as `null`, and a page after it would read as
 * one) tagged, so they come back as themselves.
 */
const encodeKey = (value: unknown): Option.Option<unknown> => {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return Option.some({ $number: String(value) })
  }
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return Option.some(value)
  }
  if (value instanceof Date) return Option.some({ $date: value.toISOString() })
  if (typeof value === 'bigint') return Option.some({ $bigint: value.toString() })
  if (value instanceof Stored) return Option.map(encodeKey(value.value), $stored => ({ $stored }))
  return Option.none()
}

const decodeKey = (value: unknown): Option.Option<unknown> => {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return Option.some(value)
  }
  if (typeof value === 'object' && Object.keys(value).length === 1) {
    if ('$date' in value && typeof value.$date === 'string') {
      const date = new Date(value.$date)
      return Number.isNaN(date.getTime()) ? Option.none() : Option.some(date)
    }
    if ('$bigint' in value && typeof value.$bigint === 'string' && /^-?\d+$/.test(value.$bigint)) {
      return Option.some(BigInt(value.$bigint))
    }
    if ('$number' in value && typeof value.$number === 'string' && nonFinite.has(value.$number)) {
      return Option.some(Number(value.$number))
    }
    if ('$stored' in value)
      return Option.map(decodeKey(value.$stored), stored => new Stored({ value: stored }))
  }
  return Option.none()
}

/**
 * A cursor holding the order's key values at the row a page ended on, the id
 * among them: where the page ended, whatever that row does after. None when a
 * value is of a kind JSON cannot carry back, which pages by the row's id.
 */
export const keyCursor = (values: ReadonlyArray<unknown>): Option.Option<string> =>
  Option.map(Option.all(values.map(encodeKey)), keys => KEYED + JSON.stringify(keys))

/**
 * A cursor naming the row a page ended on by its id, for an order whose key
 * values JSON cannot carry: it says it is an id, so an id that is the text of
 * another cursor is never read as that cursor.
 */
export const idCursor = (id: string): string => KEYED + JSON.stringify({ id })

/** What a cursor says: where its page ended, the row it ended on, or nothing this server minted. */
export type CursorRead = Data.TaggedEnum<{
  Keys: { readonly values: ReadonlyArray<unknown> }
  Id: { readonly id: string }
  Invalid: {}
}>
export const CursorRead = Data.taggedEnum<CursorRead>()

/**
 * What a cursor says: the key values a keyed one holds, checked against the
 * order it pages (a client sends it, so nothing is trusted that is not one of
 * these values, and one its column can hold), or the id an `idCursor` names. A cursor says which it is, so
 * it reads one way whatever ids the table holds: a bare id is neither, and is
 * refused, since any text may be a row's id.
 */
export const readCursor = (cursor: string, terms: ReadonlyArray<OrderTerm>): CursorRead => {
  if (!cursor.startsWith(KEYED)) return CursorRead.Invalid()
  let parsed: unknown
  try {
    parsed = JSON.parse(cursor.slice(KEYED.length))
  } catch {
    return CursorRead.Invalid()
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Object.keys(parsed).length === 1 &&
    'id' in parsed &&
    typeof parsed.id === 'string'
  )
    return CursorRead.Id({ id: parsed.id })
  if (!Array.isArray(parsed) || parsed.length !== terms.length) return CursorRead.Invalid()
  const held = parsed.map((each, index) =>
    Option.filter(
      decodeKey(each),
      value =>
        value === null ||
        Option.match(formOf(terms[index]!), {
          onNone: () => true,
          onSome: ({ bind }) => Option.isSome(bind(value)),
        }),
    ),
  )
  return Option.match(Option.all(held), {
    onNone: () => CursorRead.Invalid(),
    onSome: values => CursorRead.Keys({ values }),
  })
}
