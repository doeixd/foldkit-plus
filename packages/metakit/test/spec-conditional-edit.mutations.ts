const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/evaluate.ts', find, replace }],
  tests: ['packages/metakit/test/spec-conditional-edit.test.ts'],
})

export default [
  edit('read a direct replacement as a term', " || op.id === 'arr.with'", ''),
  edit(
    'place the last row instead of the replacement',
    'editedList(answered.success, index)',
    'editedList(answered.success, answered.success.length - 1)',
  ),
  edit(
    'retain storage in a conditional replacement',
    "edit.op.id === 'arr.append'",
    "(edit.op.id === 'arr.append' || edit.op.id === 'arr.with')",
  ),
  edit(
    'read the unchanged arm of a conditional append as a term',
    'source === each, element, destination',
    'false, element, destination',
  ),
]
