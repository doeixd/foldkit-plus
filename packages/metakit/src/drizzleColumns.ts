/**
 * How `Drizzle.*` reads a column by its declared type: a Postgres column
 * whose text compares otherwise than the driver reads it is refused or read
 * as its text, and a join's key is text by its type.
 */
import { Column, is, sql, type SQLChunk } from 'drizzle-orm'
import { Option, Result } from 'effect'
import { LowerUnsupportedError } from './passes/error.js'
import { sqlLowerPass, sqlTargetId, type SqlDialect } from './sqlPieces.js'

/**
 * A Postgres column type whose comparison of text is not the driver's read
 * of it: `char(n)` pads with spaces it then ignores, `citext` folds case, and
 * a declared collation may be nondeterministic. No collation on the
 * comparison repairs `char(n)`, so a column of these is refused where it is read.
 */
const inexactText = /^\s*(?:(?:char|character)\b(?!\s+varying)|bpchar\b|citext\b)|\bcollate\b/i

/**
 * `chunk`, a column the lowering reads (by its table key `key`, else its
 * name), refused where it compares text otherwise than evaluation.
 */
export const exactColumn = (
  dialect: SqlDialect,
  chunk: SQLChunk,
  key?: string,
): Result.Result<SQLChunk, LowerUnsupportedError> => {
  if (dialect !== 'postgres' || !is(chunk, Column)) return Result.succeed(chunk)
  const type = chunk.getSQLType()
  const name = key ?? chunk.name
  return inexactText.test(type)
    ? Result.fail(
        new LowerUnsupportedError({
          target: sqlTargetId,
          pass: sqlLowerPass,
          parts: [
            {
              at: [name],
              node: Option.none(),
              detail: `the column "${name}" is ${type}, which compares text otherwise than the driver reads it`,
              fix: 'declare the column text or varchar, under a deterministic collation',
            },
          ],
        }),
      )
    : Result.succeed(chunk)
}

/**
 * `rendered`, the column `chunk` read where a term reads it: a Postgres `uuid`
 * or enum column as its text (`"u"::text`), which is what the driver reads.
 * A `uuid` compares case-blind and an enum orders by its declaration, and
 * either raises on text it cannot hold or a text function, where evaluation
 * compares the text by code point.
 */
export const readColumn = (dialect: SqlDialect, chunk: SQLChunk, rendered: SQLChunk): SQLChunk =>
  dialect === 'postgres' &&
  is(chunk, Column) &&
  (chunk.dataType === 'string uuid' || chunk.dataType === 'string enum')
    ? sql`${rendered}::text`
    : rendered

/** Whether a join's key column holds text: `text` or `varchar` (others are refused or not text). */
export const textKey = (chunk: SQLChunk): boolean =>
  is(chunk, Column) && chunk.dataType === 'string'
