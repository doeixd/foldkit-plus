const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-reads.test.ts'],
})

export default [
  change(
    'a page rebuild drops its duplicate refusal',
    'ops/rows',
    'return new Node.Refusal({ reason, at, detail })',
    'return result',
  ),
  change(
    'a filtered list loses its index',
    'ops/rows',
    'return readerOf(source)!.rebuild(source, result)',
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
  change('a path reads a table as an object', 'ops/eval', 'if (isTable(value)) {', 'if (false) {'),
  change(
    'folds accept arrays only',
    'loweredTable',
    'isArray(value) ? value : tableRows(value)',
    'isArray(value) ? value : undefined',
  ),
  change(
    'a lowered fold counts a partial source',
    'loweredRows',
    "if (isPart(source)) throw new Refusal('unsupported', `rows.${id}`, PARTIAL_LIST)",
  ),
  change(
    'a lowered path treats known rows as positions',
    'loweredBase',
    "if (isPart(from)) throw new Refusal('unsupported', 'path', PARTIAL_LIST)",
  ),
]
