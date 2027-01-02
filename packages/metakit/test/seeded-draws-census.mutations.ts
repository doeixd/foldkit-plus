/** `pnpm mutate packages/metakit/test/seeded-draws-census.mutations.ts`: what the search of the census must find, and leave. */
const file = './seeded-draws-census.test.ts'
const tests = ['packages/metakit/test/seeded-draws-census.test.ts']

const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a constant written before the state is not seen',
    String.raw`(?:\1, [\d_]+|[\d_]+, \1)`,
    String.raw`\1, [\d_]+`,
  ),
  edit(
    'a state given back for its caller to take a remainder of is not seen',
    String.raw`return \1(?: %|;?\n)`,
    String.raw`return \1 %`,
  ),
  edit('a remainder on the same line is not seen', String.raw`(?:\)[^\n]*\) %|`, '(?:'),
  edit(
    'a draw by the high bits is found too',
    String.raw`return \1(?: %|;?\n)`,
    String.raw`return \(?\1`,
  ),
]
