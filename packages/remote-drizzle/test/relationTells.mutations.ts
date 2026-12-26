/**
 * A binding's order that does not say what it tells:
 * `pnpm mutate packages/remote-drizzle/test/relationTells.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/orderAsks.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/relationTells.test.ts'],
})

export default [
  edit('a column inside SQL is not read', 'return key.queryChunks.flatMap(columnsIn)', 'return []'),
  edit(
    'the id and the parent are taken to tell',
    '.filter(column => !untold.includes(column))',
    '',
  ),
  edit(
    'a link table’s column is taken for the row’s own',
    "table === binding.table ? ''",
    "true ? ''",
  ),
  edit(
    'a column is disclosed of the first list alone',
    'reads.length > 0 ? reads : lists.slice(0, 1)',
    'lists.slice(0, 1)',
  ),
  edit(
    'a source does not say what its relations are ordered by',
    '...(asks.size === 0 ? {} : { asks }),',
    '',
    '../src/index.ts',
  ),
]
