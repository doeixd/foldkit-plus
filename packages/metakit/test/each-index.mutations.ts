const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/machineEachFold.ts', find, replace }],
  tests: ['packages/metakit/test/each-index.test.ts'],
})

export default [
  change(
    'guard cannot scan an indexed page',
    "const elements = listRows(source)\n          if (elements === undefined) return Node.illTyped('rows.any'",
    "const elements = undefined\n          if (elements === undefined) return Node.illTyped('rows.any'",
  ),
  change(
    'judge rejects a page table',
    'const elements = listRows(rawSource)',
    'const elements = undefined',
  ),
  change('a placed patch loses its index', 'return foldList(source, elements, out)', 'return out'),
  change(
    'an entry index hides duplicate matching rows',
    'return duplicateKeyRefusal(element, keyField)',
    'return false',
  ),
]
