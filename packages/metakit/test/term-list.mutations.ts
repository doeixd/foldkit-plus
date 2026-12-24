const tests = ['packages/metakit/test/term-list.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/loweredTable.ts', find, replace }],
  tests,
})

export default [
  edit(
    'a term refuses to append a row without a key',
    'reader.append(list, row, reject)',
    'reader.append(list, row)',
  ),
  edit(
    'a pinned fallback writes the first position',
    'reader.positionOf(list, position.key)!',
    '0',
  ),
  edit(
    'a fold refuses unindexable output',
    'reader.rebuild(source, rows, reject)',
    'reader.rebuild(source, rows)',
  ),
  edit(
    'partial rows become a complete list',
    'if (isPart(table)) return edit(reader, rejectIndex)',
    '',
  ),
  edit(
    'a getter can fake an index refusal',
    'if (declined === undefined || error !== declined) throw error',
    'if (!error) throw error',
  ),
  edit(
    'every keyed refusal permits fallback',
    'if (indexRefused(error)) declined = error',
    'declined = error',
  ),
]
