/**
 * What a through table must promise: that it links two rows at most once.
 * Without it a child is listed twice for one parent, and a page's cursor,
 * which names the child, stands at either of its places.
 */
import { getTableName, type AnyColumn, type Table } from 'drizzle-orm'
import { getTableConfig as sqliteTableConfig } from 'drizzle-orm/sqlite-core'
import { isPostgresTable, isSqliteTable, postgresOperations } from './dialect.js'

/** Each set of columns `table` holds no two rows alike in, by name. */
const uniqueSets = (table: Table): ReadonlyArray<ReadonlyArray<string>> => {
  const config = isPostgresTable(table)
    ? postgresOperations().tableConfig(table)
    : isSqliteTable(table)
      ? sqliteTableConfig(table)
      : undefined
  if (config === undefined) return []
  const keys = [...config.primaryKeys, ...config.uniqueConstraints].map(({ columns }) =>
    columns.map(({ name }) => name),
  )
  const indexes = config.indexes.flatMap(({ config: { unique, where, columns } }) => {
    const names = columns.flatMap(column =>
      'name' in column && typeof column.name === 'string' ? [column.name] : [],
    )
    // Over part of the rows, or over an expression, it promises nothing of two columns.
    return unique && where === undefined && names.length === columns.length ? [names] : []
  })
  const alone = config.columns.flatMap(({ name, isUnique, primary }) =>
    isUnique === true || primary ? [[name]] : [],
  )
  return [...keys, ...indexes, ...alone]
}

/** Refuses a relation through a table that may link one pair of rows twice. */
export const holdsLinkPair = (
  relation: string,
  {
    through,
    localColumn,
    foreignColumn,
    assumeUnique,
  }: {
    readonly through: Table
    readonly localColumn: AnyColumn
    readonly foreignColumn: AnyColumn
    readonly assumeUnique?: true | undefined
  },
): void => {
  const pair = [localColumn.name, foreignColumn.name]
  if (assumeUnique || uniqueSets(through).some(set => set.every(name => pair.includes(name))))
    return
  const table = getTableName(through)
  throw new Error(
    `[foldkit-remote-drizzle] ${relation} goes through table "${table}", which may link the same two rows twice; add a primary key or a unique index on ("${pair.join('", "')}"), or vouch for one the table does not declare with assumeUnique`,
  )
}
