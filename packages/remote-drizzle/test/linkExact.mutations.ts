/**
 * A link found equal to another row's id, one reader at a time:
 * `pnpm mutate packages/remote-drizzle/test/linkExact.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string, test = 'linkExact') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/remote-drizzle/test/${test}.test.ts`],
})

export default [
  edit(
    'a link holds an id under its column’s collation',
    'pointsAt',
    'onSome: exact => sql`(${eq(link, id)} and ${same(link, sql`${exact} = ${id}`)})`,',
    'onSome: () => eq(link, id),',
  ),
  edit(
    'a link is compared so that no index serves',
    'pointsAt',
    'sql`(${eq(link, id)} and ${same(link, sql`${exact} = ${id}`)})`',
    'sql`(${exact} = ${id})`',
  ),
  edit(
    'Postgres takes the second equality of a link to drop rows',
    'pointsAt',
    'isPostgresColumn(link) ? sql`(case when ${held} then 1 end) is not null` : held',
    'held',
    'collectionWork',
  ),
  edit(
    'Postgres finds each child again by a join of its choosing',
    'index',
    'const isPostgres = isPostgresColumn(side.parent)\n            const once',
    'const isPostgres = false\n            const once',
    'collectionWork',
  ),
  edit(
    'a cascade follows links under their column’s collation',
    'pointsAt',
    'onSome: exact => sql`(${link}, ${exact}) in (select id, id from (${ids}) as pointed)`,',
    'onSome: () => sql`${link} in (${ids})`,',
  ),
  edit(
    'a row is written by another spelling of its id',
    'pointsAt',
    'exactId(column, id) ? pointsAt(column, id) : sql`1 = 0`',
    'pointsAt(column, id)',
  ),
  edit(
    'a row is written by its id under the column’s collation',
    'pointsAt',
    'exactId(column, id) ? pointsAt(column, id) : sql`1 = 0`',
    'exactId(column, id) ? eq(column, id) : sql`1 = 0`',
  ),
  edit(
    'a rule asks related rows under their link’s collation',
    'render',
    "pointsAt(linkOf(pointing, relation, query), columnFor(anchor, 'id', query))",
    "sql`${linkOf(pointing, relation, query)} = ${columnFor(anchor, 'id', query)}`",
  ),
  edit(
    'a through table is joined under its column’s collation',
    'index',
    'on: pointsAt(relation.foreignColumn, child)',
    'on: eq(relation.foreignColumn, child)',
  ),
  edit(
    'the first children of a parent are another’s',
    'index',
    'withFilters(pointsAt(side.parent, sql`foldkit_parents.p`), ...filters)',
    'withFilters(sql`${side.parent} = foldkit_parents.p`, ...filters)',
  ),
  edit(
    'a viewer’s rows are found under their link’s collation',
    'index',
    'pointsAt(viewing.column, reader.value)',
    'eq(viewing.column, reader.value)',
  ),
  edit(
    'a cursor names a row of another parent',
    'index',
    'pointsAny(side.parent, parentKeys)',
    'among(side.parent, parentKeys)',
  ),
  edit(
    'two parents are counted as one',
    'index',
    '{ count, parent: letters(side.parent) }',
    '{ count, parent: side.parent }',
  ),
]
