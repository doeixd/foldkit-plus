const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-reads.test.ts'],
})

export default [
  change(
    'a strict page rebuild drops its duplicate refusal',
    'pathStore',
    'return new Refusal({ reason, at, detail })',
    'return null',
  ),
  change(
    'a page rebuild refuses duplicate rows inside a patch',
    'loweredTable',
    'return termRebuild(source, result)',
    'return reader.rebuild(source, result)',
  ),
  change(
    'a pinned keep loses its source index',
    'ops/folds',
    'return Option.some(termRebuild(list, result))',
    'return Option.some(result)',
  ),
  change(
    'a filtered list loses its index',
    'pathStore',
    'return editTable(reader, () => foldedRows(reader, source, result))',
    'return result',
  ),
  change(
    'count ignores table rows',
    'ops/arrOps',
    'isList(items) ? items.length',
    'Array.isArray(items) ? items.length',
  ),
  change(
    'indexed reads return the first row',
    'keyedTable',
    '=> entryAt(table, index)[2]',
    '=> entryAt(table, 0)[2]',
  ),
  change('a path reads a table as an object', 'pathRead', 'if (isTable(value)) {', 'if (false) {'),
  change(
    'folds accept arrays only',
    'loweredTable',
    'isArray(value) ? value : tableRows(value)',
    'isArray(value) ? value : undefined',
  ),
  change(
    'a lowered fold counts a partial source',
    'loweredRows',
    "if (typeof items === 'string') throw new Refusal('unsupported', `rows.${id}`, items)",
  ),
  change(
    'a lowered path treats known rows as positions',
    'loweredBase',
    "requireWhole(from, 'path')",
  ),
]
