/**
 * When a database takes two names for one: SQLite whatever the case of their
 * ASCII letters, Postgres where they share their first 63 bytes.
 */
import type { SqlDialect } from './sqlPieces.js'

/** ASCII-fold A–Z to a–z, matching SQLite's identifier comparison (`sqlite3StrICmp`). */
const foldAscii = (name: string): string => name.replace(/[A-Z]/g, ch => ch.toLowerCase())

/** How many bytes of UTF-8 of an identifier Postgres keeps (`NAMEDATALEN` less one). */
const POSTGRES_NAME_BYTES = 63

/** `name` as Postgres holds it: the whole characters of its first 63 bytes of UTF-8. */
const cutAsPostgres = (name: string): string => {
  let bytes = 0
  let end = 0
  for (const char of name) {
    const point = char.codePointAt(0)!
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
    if (bytes > POSTGRES_NAME_BYTES) return name.slice(0, end)
    end += char.length
  }
  return name
}

/**
 * What a database knows an unquoted `name` by: SQLite its letters whatever
 * their ASCII case, Postgres its first 63 bytes, past which it drops the rest.
 */
export const identKey = (name: string, dialect: SqlDialect): string =>
  dialect === 'sqlite' ? foldAscii(name) : cutAsPostgres(name)

/**
 * `identKey` of a column written as SQL text (`"a"`, `t."a"`): each quoted
 * name in it by its own. Any other text (an expression a caller's `column`
 * gives) is known whole.
 */
export const columnKey = (text: string, dialect: SqlDialect): string =>
  dialect === 'sqlite'
    ? foldAscii(text)
    : text.replace(/"((?:[^"]|"")*)"/g, (_, name: string) =>
        JSON.stringify(cutAsPostgres(name.replaceAll('""', '"'))),
      )

/** Whether two SQL identifiers name the same identifier under `dialect`. */
export const sameIdent = (a: string, b: string, dialect: SqlDialect): boolean =>
  identKey(a, dialect) === identKey(b, dialect)
