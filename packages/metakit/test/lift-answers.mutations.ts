const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/pathJoin.ts', find, replace }],
  tests: ['packages/metakit/test/lift-answers.test.ts'],
})
export default [
  edit(
    "a read of the whole becomes the Schema's read without a word",
    'if (endsAsPlace(read, ast.value)) return true',
    'return true',
  ),
  edit(
    'a read of the whole is put at a place read by its Schema as it is',
    'if (endsAsPlace(read, ast.value)) return true',
    'return false',
  ),
]
