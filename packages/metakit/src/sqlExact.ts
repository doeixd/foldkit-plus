/**
 * Text compared by code point, as evaluation compares it, whatever collation a
 * column declares: the one spelling per dialect, and where each comparison
 * puts it.
 */
import { Option } from 'effect'
import { isSqlPiece, onlyPiece, q, type Sql, type SqlDialect } from './sqlPieces.js'

/**
 * The clause that compares text by code point: SQLite's `BINARY` (against
 * `NOCASE`, `RTRIM`), Postgres's `C` (against a nondeterministic collation).
 * Every exact text comparison is spelled through here: ordering, equality,
 * membership and the pattern tests.
 */
export const exactCollation = (dialect: SqlDialect): string =>
  dialect === 'sqlite' ? ' COLLATE BINARY' : ' COLLATE "C"'

/** `sql`, a text operand, compared by code point where `needed`. */
export const exactText = (
  dialect: SqlDialect,
  sql: Sql,
  needed = true,
  parenthesize = false,
): Sql => {
  if (!needed) return sql
  const clause = exactCollation(dialect)
  return parenthesize ? q`(${sql}${clause})` : q`${sql}${clause}`
}

/**
 * The clause after a term (a column, or a value computed from one) in a text
 * comparison where `needed`: SQLite's alone, as a SQLite column of any type
 * takes a collation. Postgres pins the bound value instead (`exactValue`): a
 * term may be a column of a type that takes no collation (`uuid`, an enum),
 * where the clause raises. Between two terms Postgres pins neither (a join's
 * keys excepted, `joinCollation`), and a column a Postgres comparison reads as
 * text is `text` or `varchar` under a deterministic collation (`docs/targets.md`).
 */
export const sqliteCollation = (dialect: SqlDialect, needed = true): string =>
  dialect === 'sqlite' && needed ? exactCollation(dialect) : ''

/**
 * SQL true where the text `value` is not empty. The Schema's check admits text
 * holding a NUL, so this asks the bytes and not `Eq.is`, which refuses one.
 */
export const notEmptyPredicate = (value: Sql, dialect: SqlDialect): Sql =>
  dialect === 'sqlite'
    ? q`((${value})${sqliteCollation(dialect)} <> '')`
    : q`((${value}) <> ''${exactCollation(dialect)})`

/** `sql`, a term, pinned on SQLite where `needed`, as `sqliteCollation` pins one. */
export const withSqliteBinary = (
  dialect: SqlDialect,
  sql: Sql,
  needed = true,
  parenthesize = false,
): Sql => exactText(dialect, sql, dialect === 'sqlite' && needed, parenthesize)

/**
 * The clause after a join's foreign key, where its keys hold `text`: SQLite's
 * `BINARY`, as on any term. Postgres finds no collation between two key
 * columns of different collations and raises; it compares them under the
 * database's own, which is deterministic, so by code point, and an index under
 * it still serves the join. A key of another type takes no collation.
 */
export const joinCollation = (dialect: SqlDialect, text: boolean): string =>
  dialect === 'sqlite' ? exactCollation(dialect) : text ? ' COLLATE "default"' : ''

/**
 * An equality or membership test `plain`, and `pinned`, the same test with
 * its bound text pinned (`exactValue`): both where they differ. Postgres uses
 * an index only under the collation it was built with, so `plain` lets an
 * index of the column's own collation find the rows, and `pinned` keeps only
 * those equal by code point. A pinned test that is true is true unpinned too.
 */
export const exactMatch = (plain: Sql, pinned: Sql): Sql =>
  pinned.length === plain.length ? plain : q`(${plain} AND ${pinned})`

/**
 * `sql` compared by code point on Postgres where it is a bound text value: a
 * lone `Value` piece holding text or a list of text. Postgres resolves a bound
 * value to the type of the column it meets and drops the clause where that
 * type takes no collation, so it pins a text column and leaves a `uuid` or an
 * enum compared as its type compares, which `Drizzle.*` avoids by reading such
 * a column as its text. SQLite pins the term instead (`sqliteCollation`).
 */
export const exactValue = (dialect: SqlDialect, sql: Sql): Sql => {
  if (dialect !== 'postgres') return sql
  const text = (value: unknown) =>
    typeof value === 'string' ||
    (Array.isArray(value) && value.length > 0 && value.every(each => typeof each === 'string'))
  return Option.exists(onlyPiece(sql), piece => isSqlPiece('Value')(piece) && text(piece.value))
    ? exactText(dialect, sql)
    : sql
}
