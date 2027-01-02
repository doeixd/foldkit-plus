const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/stepWhy.ts', find, replace }],
  tests: ['packages/metakit/test/step-why.test.ts'],
})
export default [
  edit(
    'a refused row is named by its own place',
    "origin: { _tag: 'Write', target }, at: concat(place, why.at)",
    "origin: { _tag: 'Write', target }",
  ),
  edit(
    'a failed check stays owed to the write inside the row',
    "origin: { _tag: 'Write', target }, at",
    'at',
  ),
  edit('a value no copy reads is named in the row alone', "    case 'Unreadable':\n", ''),
]
