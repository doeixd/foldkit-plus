/**
 * Lowered pieces rendered as SQL text with numbered (`$1`) or positional
 * (`?`) parameters: what `@doeixd/metakit/sql` and
 * `@doeixd/metakit/aggregates/sql` write. The text form of `sqlRenderer.ts`.
 */
import { Result, type Option } from 'effect'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import type { ParameterCast, Sql, SqlDialect } from './sqlPieces.js'
import type { RowSchema } from './sqlPresence.js'
import { quoteIdentFor } from './sqlRender.js'
import {
  rendering,
  SqlRow,
  type RelatedTable,
  type RelatedTables,
  type SqlParam,
} from './sqlRenderer.js'

export { asParam, type SqlParam } from './sqlRenderer.js'

/**
 * Where the rows related to a row through a relation are: their table, the
 * column of it that holds the id of the row they point at, and the column of
 * the row's own table that id is (default `id`).
 */
export interface RelationTable extends RelatedTable<string, string> {}

/**
 * The table of each relation a `Rows` node over related rows names, as
 * `[relation, table]` pairs. A relation listed twice throws.
 */
export type RelationTables = RelatedTables<string, string>

/** A statement or a term of one, and the values it binds in the order its placeholders take them. */
export interface SqlFragment<D extends SqlDialect = SqlDialect> {
  readonly text: string
  readonly params: ReadonlyArray<SqlParam<D>>
}

/** How a path under the row becomes SQL for its column; the default quotes its segments joined by `_`. */
export type ColumnName = (segments: ReadonlyArray<string>) => string

const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`

export const defaultColumn: ColumnName = segments => quoteIdent(segments.join('_'))

const sameText = (sql: string): string => sql
const joinText = (parts: ReadonlyArray<string>): string => parts.join('')

/**
 * Renders pieces as text. One per statement: a value takes its number, or its
 * place among the `?`, as it is written, so a value written twice is bound twice.
 */
export const renderer = <D extends SqlDialect>(options: {
  readonly dialect: D
  readonly column: ColumnName
  /** The Schemas of the rows read and written; none where no Schema is known. */
  readonly rows: ReadonlyArray<RowSchema>
  /** The Schemas of the rows it leaves, where they are not `rows`. */
  readonly into?: ReadonlyArray<RowSchema> | undefined
  readonly inline: boolean
  readonly parameterLimit?: number | undefined
  readonly foreign?: ForeignLowerings | undefined
  readonly table?: string | undefined
  readonly relations?: RelationTables | undefined
  /** Keeps a bound value itself, and says how many are kept; default `params`. */
  readonly onParam?: ((value: SqlParam) => number) | undefined
  readonly onValue?:
    | ((value: unknown, cast: ParameterCast | undefined) => Option.Option<string>)
    | undefined
}) => {
  const { dialect } = options
  const params: Array<SqlParam<D>> = []
  // cast: `bound` gives SQLite a number or text for every value `asParam` takes.
  const keep = options.onParam ?? ((value: SqlParam) => params.push(value as SqlParam<D>))
  const named = (name: string, role: string) =>
    Result.map(quoteIdentFor(name, dialect, role), label => ({ ref: label, label }))
  const { column, render } = rendering<string | undefined, string, string, string>(
    {
      table: name => ({
        name,
        at: segments => {
          const label = options.column(segments)
          const found = { ref: label, label }
          return options.column === defaultColumn
            ? Result.map(quoteIdentFor(segments.join('_'), dialect, 'column name'), () => found)
            : Result.succeed(found)
        },
        named,
        id: role => named('id', role),
      }),
      text: sameText,
      param: value => {
        const place = keep(value)
        return dialect === 'postgres' ? `$${place}` : '?'
      },
      join: joinText,
      column: (ref, row) =>
        SqlRow.$match(row, {
          Own: () => ref,
          Outer: () => (options.table === undefined ? ref : `${quoteIdent(options.table)}.${ref}`),
          Related: ({ alias }) => `${quoteIdent(alias)}.${ref}`,
        }),
      from: (table = '', alias) => Result.succeed(`${quoteIdent(table)} AS ${quoteIdent(alias)}`),
    },
    { ...options, table: options.table },
  )
  return {
    params,
    column: (segments: ReadonlyArray<string>): Result.Result<string, LowerUnsupportedError> =>
      Result.map(column(segments), found => found.label),
    render: (sql: Sql) => render(sql),
  }
}
