/**
 * How a column of a declared type is read, for a library that knows its
 * columns' types (`SqlWriter`): a Postgres column whose text compares
 * otherwise than the driver reads it is refused or read as its text, and a
 * join's key is text by its type. A declared type is read and never written.
 */
import { Option, Result } from 'effect'
import { LowerUnsupportedError } from './passes/error.js'
import { sqlLowerPass, sqlTargetId, type SqlDialect } from './sqlPieces.js'

/**
 * A column's declared type: its SQL, and whether it is an enum of the
 * database's or an array, which the SQL alone does not say (an enum's is its name).
 */
export interface SqlColumnType {
  readonly sql: string
  readonly kind: 'scalar' | 'enum' | 'array'
}

/**
 * A Postgres column type whose comparison of text is not the driver's read
 * of it: `char(n)` pads with spaces it then ignores, `citext` folds case, and
 * a declared collation may be nondeterministic. No collation on the
 * comparison repairs `char(n)`, so a column of these is refused where it is read.
 */
const inexactText = /^\s*(?:(?:char|character)\b(?!\s+varying)|bpchar\b|citext\b)|\bcollate\b/i
const text = /^\s*(?:text|varchar|character\s+varying)\b/i

/** Refuses the column `name` where its type compares text otherwise than evaluation. */
const exactColumn = (
  dialect: SqlDialect,
  type: SqlColumnType,
  name: string,
): Result.Result<void, LowerUnsupportedError> =>
  dialect === 'postgres' && type.kind !== 'enum' && inexactText.test(type.sql)
    ? Result.fail(
        new LowerUnsupportedError({
          target: sqlTargetId,
          pass: sqlLowerPass,
          parts: [
            {
              at: [name],
              node: Option.none(),
              detail: `the column "${name}" is ${type.sql}, which compares text otherwise than the driver reads it`,
              fix: 'declare the column text or varchar, under a deterministic collation',
            },
          ],
        }),
      )
    : Result.void

/**
 * Whether a term reads the column as its text (`"u"::text`), which is what the
 * driver reads: a Postgres `uuid` or enum. A `uuid` compares case-blind and an
 * enum orders by its declaration, and either raises on text it cannot hold or
 * a text function, where evaluation compares the text by code point.
 */
const readAsText = (dialect: SqlDialect, type: SqlColumnType): boolean =>
  dialect === 'postgres' &&
  (type.kind === 'enum' || (type.kind === 'scalar' && /^\s*uuid\s*$/i.test(type.sql)))

/** Whether a join's key of this type holds text. */
const holdsText = (type: SqlColumnType): boolean => type.kind === 'scalar' && text.test(type.sql)

/** How a column of a declared type is read. */
export interface ColumnRead {
  /** The column's name in its table, unquoted. */
  readonly name: string
  /** Refuses the column, called `name`, where its type compares text otherwise. */
  readonly exact: (name: string) => Result.Result<void, LowerUnsupportedError>
  /** A term reads it as its text. */
  readonly asText: boolean
  /** As a join's key, it holds text. */
  readonly holdsText: boolean
}

export const columnRead = (dialect: SqlDialect, name: string, type: SqlColumnType): ColumnRead => ({
  name,
  exact: name => exactColumn(dialect, type, name),
  asText: readAsText(dialect, type),
  holdsText: holdsText(type),
})
