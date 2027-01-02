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
    'a type unknown here is taken for one that keeps letters apart',
    'columnKind',
    " value.test(type) ? 'Value' : 'Unknown'",
    " 'Value'",
  ),
  edit(
    'a type unknown here is collated and not read as text',
    'cursor',
    "kind === 'Enum' || kind === 'Unknown' ? sql",
    "kind === 'Enum' ? sql",
  ),
  edit(
    'an id a customType decodes is compared as sent',
    'cursor',
    'decodes(column)\n      ?',
    'false\n      ?',
  ),
  edit(
    'an id is compared as its type would write it',
    'cursor',
    'decodes(column)\n      ?',
    'true\n      ?',
  ),
  edit('two texts of one numeric are one id', 'columnKind', ": 'Spelled'", ": 'Value'"),
  edit(
    'a numeric read as a number has an id for each of its texts',
    'columnKind',
    'return decodes(column) || /^(?:number|bigint)/.test(String(column.dataType))',
    'return false',
  ),
  edit(
    'an interval is taken for an integer by its name',
    'pointsAt',
    '!/^int\\d/.test(size)',
    "!size.startsWith('int')",
  ),
  edit(
    'an id is compared as sent, where its column encodes it',
    'cursor',
    'isSQLWrapper(value) ? value : sql.param(value, column)',
    'value',
  ),
  edit(
    'a list of ids is compared as sent, where its type writes each another way',
    'among',
    'array(select ${collated.value(sql`x`)} from',
    'array(select x from',
  ),
  edit(
    'a link holds an id under its column’s collation',
    'pointsAt',
    'onSome: ({ key, value }) =>\n      sql`(${eq(link, id)} and ${same(link, sql`${key} = ${id === null ? id : value(id)}`)})`,',
    'onSome: () => eq(link, id),',
  ),
  edit(
    'a link is compared so that no index serves',
    'pointsAt',
    'sql`(${eq(link, id)} and ${same(link, sql`${key} = ${id === null ? id : value(id)}`)})`',
    'sql`(${key} = ${id === null ? id : value(id)})`',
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
    'sql`(${link}, ${key}) in (select id, ${letterOf(link)} from (${ids}) as pointed)`',
    'sql`${link} in (${ids})`',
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
  edit(
    'a cascade leaves out a row whose id folds to one it has',
    'cascade',
    'const first = sql`select ${own}, ${letters(own)} from',
    'const first = sql`select ${own}, ${own} from',
  ),
  edit(
    'a cascade spares a row whose id folds to the deleted one’s',
    'cascade',
    '${pointsAmong(own, reached)} and not ${isRow(own, id)}`',
    '${pointsAmong(own, reached)} and ${own} <> ${id}`',
  ),
  edit(
    'Postgres drops an id that folds to another',
    'pointsAt',
    'in (select id, ${letterOf(link)} from',
    'in (select id, id from',
  ),
  edit(
    'a clear spares a row whose id folds to one that goes',
    'index',
    'sql`not ${pointsAmong(own, held.removed(step, id))}`',
    'sql`${own} not in (${held.removed(step, id)})`',
  ),
  edit(
    'a clear spares a row whose id folds to the deleted one’s',
    'index',
    '[sql`not ${isRow(own, id)}`]',
    '[sql`${own} <> ${id}`]',
  ),
  edit(
    'a delete takes a row whose id folds to one it takes',
    'index',
    '.delete(step.binding.table)\n            .where(pointsAmong(idColumn(step.binding), removedBy(step)))',
    '.delete(step.binding.table)\n            .where(sql`${idColumn(step.binding)} in (${removedBy(step)})`)',
  ),
  edit(
    'a read gives a row not asked for',
    'index',
    "asked.has(String(row['id']))",
    'asked.size > 0',
  ),
  edit(
    'a mutation reads back a row it did not name',
    'index',
    ".where(isRow(idColumn(binding), id)),\n        'Database query failed'",
    ".where(whereIds(binding, [id])),\n        'Database query failed'",
  ),
]
