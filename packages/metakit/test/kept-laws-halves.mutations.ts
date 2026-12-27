const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './kept-laws.test.ts', find, replace }],
  tests: ['packages/metakit/test/kept-laws.test.ts'],
})
export default [
  mutation('a half drops a case', '    [12, 24],\n', '    [12, 23],\n'),
  mutation('a half repeats a case', '    [12, 24],\n', '    [11, 24],\n'),
]
