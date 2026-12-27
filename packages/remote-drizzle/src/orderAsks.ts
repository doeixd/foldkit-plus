/**
 * What an order given in Drizzle tells of: the members whose columns its terms
 * read, as the server knows them (`RemoteServer.queryAsks`, `relationAsks`).
 */
import { Column, getColumnTable, getTableName, is, SQL, type AnyColumn } from 'drizzle-orm'
import type { Asked, Discloses } from 'foldkit-remote-server'
import type { AnyEntityBinding } from './binding.js'
import type { OrderTerm } from './cursor.js'

/** The columns `key` reads: itself, or those written into an expression. SQL's own text is not read. */
export const columnsIn = (key: unknown): ReadonlyArray<AnyColumn> => {
  if (is(key, Column)) return [key]
  if (is(key, SQL)) return key.queryChunks.flatMap(columnsIn)
  if (is(key, SQL.Aliased)) return columnsIn(key.sql)
  return Array.isArray(key) ? key.flatMap(columnsIn) : []
}

/** The field or link `column` is bound to, or a name no member has. */
const memberOf = (binding: AnyEntityBinding, column: AnyColumn): string => {
  const member =
    Object.keys(binding.columns).find(key => binding.columns[key] === column) ??
    Object.entries(binding.relations).find(
      ([, relation]) => relation.kind === 'one' && relation.field === column,
    )?.[0]
  if (member !== undefined) return member
  const table = getColumnTable(column)
  const at = table === binding.table ? '' : `${getTableName(table)}.`
  return `column "${at}${column.name}"`
}

/** A list's rows, and what orders them. */
export interface Ordered {
  readonly binding: AnyEntityBinding
  readonly terms: ReadonlyArray<OrderTerm>
}

/**
 * The members of `binding` that `terms` order its rows by; a column no field is
 * bound to is one no source serves. `untold` are the columns that say nothing
 * a listed row does not: its id, and the parent a list is of.
 */
export const orderAsks = (
  { binding, terms }: Ordered,
  untold: ReadonlyArray<AnyColumn>,
): ReadonlyArray<Asked> =>
  terms.flatMap(({ key }) =>
    columnsIn(key)
      .filter(column => !untold.includes(column))
      .map(column => ({
        entity: binding.name,
        key: memberOf(binding, column),
        by: 'Order',
        reached: false,
        chosen: false,
      })),
  )

/**
 * What `discloses` names, a column as the member it is of each of `lists` its
 * order reads it for; of the first, which it is then stale in, where none does.
 */
export const disclosed = (
  discloses: ReadonlyArray<Discloses | AnyColumn>,
  lists: ReadonlyArray<Ordered>,
): ReadonlyArray<{ readonly owner: { readonly name: string }; readonly key: string }> =>
  discloses.flatMap(said => {
    if (!is(said, Column)) return [said]
    const reads = lists.filter(({ terms }) =>
      terms.some(({ key }) => columnsIn(key).includes(said)),
    )
    const of = reads.length > 0 ? reads : lists.slice(0, 1)
    return of.map(({ binding }) => ({
      owner: { name: binding.name },
      key: memberOf(binding, said),
    }))
  })
