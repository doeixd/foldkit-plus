/**
 * What SQL reads a column as where a rule judges the value the driver gives of
 * it: MetaKit's table of column types says, by the use made of the column.
 */
import { columnFit, readsAs, type SqlColumnType } from '@doeixd/metakit/sql/writer'
import { sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Match, Option, Result, Schema } from 'effect'
import { isPostgresColumn } from './dialect.js'

/** What the driver gives of a column's values, by `typeof`: none where Drizzle does not say. */
const givenBy = (column: AnyColumn): string | undefined => {
  // Drizzle qualifies the kind (`string uuid`, `object date`); the kind comes first.
  const [gives] = String(column.dataType).split(' ')
  return gives === 'custom' ? undefined : gives
}

/** A column's declared type, as MetaKit's table of them asks for it. */
const typeOf = (column: AnyColumn): SqlColumnType => ({
  sql: column.getSQLType(),
  kind: column.columnType.startsWith('PgEnum') ? 'enum' : 'scalar',
  gives: givenBy(column),
})

/**
 * What a rule over text (its length, a pattern, a list of literals) reads of a
 * value of `column`, so that it judges the text the driver gives; or why it may
 * read none.
 */
export const textRead = (
  column: AnyColumn,
  value: AnyColumn | SQL,
): Result.Result<AnyColumn | SQL, string> => {
  const dialect = isPostgresColumn(column) ? 'postgres' : 'sqlite'
  const type = typeOf(column)
  return Option.match(readsAs(dialect, type, Schema.String), {
    onNone: () =>
      Match.valueTags(columnFit(dialect, type, Schema.String, 'compute'), {
        Holds: () => Result.succeed(value),
        Unknown: () => Result.succeed(value),
        Misfit: ({ why }) => Result.fail(`a ${column.getSQLType()} column ${why}`),
      }),
    onSome: ({ before, after }) => Result.succeed(sql`${sql.raw(before)}${value}${sql.raw(after)}`),
  })
}
