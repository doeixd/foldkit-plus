const tests = ['packages/metakit/test/page-table-admission.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  one(
    'a host copy has no reader for a locally made page table',
    'stateCopyForms',
    'if (isTable(value)) return copyTableRows(value, readerOf(value)!, NONE, copy, state)',
    '',
  ),
  one(
    'a vouched table is taken as proof its rows are safe',
    'tableRowsCopy',
    `const copies = rowsCopy(reader.rows(value), guide, copy, value.keyField)
  if (isStop(copies)) return copies
  return remember(copies.same ? value : reader.rebuild(value, copies.rows), copies.deep, state)`,
    'return value',
  ),
  one(
    'a step copies a partial keyed list as a whole one',
    'loweredCopy',
    'if (isPart(value)) return new Stop<Segment>([], undefined)',
    '',
  ),
  one(
    'a table proxy supplies its own declaration at an Unknown place',
    'loweredCopy',
    'if (keyed.length === 0) return NOT_MINE',
    '',
  ),
  one(
    'the page copy takes a host list but refuses a page table',
    'loweredCopy',
    'if (reader !== undefined && isTable(value)) {',
    "if (reader?.kind === 'held' && isTable(value)) {",
  ),
]
