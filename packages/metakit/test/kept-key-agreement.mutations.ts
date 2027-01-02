// The keys of Kept's distinct, group and join, and countDistinct, against Eq.is.
const tests = ['packages/metakit/test/kept-key-agreement.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'a distinct takes a keyed list for no list',
    'keptDistinct',
    'const rows = listRows(raw)',
    'const rows = Array.isArray(raw) ? listRows(raw) : undefined',
  ),
  mutation(
    'a join reads its keys by no Schema',
    'keptJoinState',
    'readSegments(row, field.segments, undefined, field)',
    'readSegments(row, field.segments)',
  ),
  mutation(
    'the key of a record keeps the order of its fields',
    'ops/valueKey',
    'names.sort(([a], [b]) => byCodePoint(a, b))',
    'names',
  ),
]
