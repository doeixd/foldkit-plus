const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-nested-set.test.ts'],
})

export default [
  edit(
    'copy a stored set as a record',
    'if (value instanceof Set) return new Set([...value].map(copyOf))',
    '',
  ),
  edit('share a stored set with the caller', 'new Set([...value].map(copyOf))', 'value'),
  edit(
    'share mutable set members with the caller',
    'new Set([...value].map(copyOf))',
    'new Set(value)',
  ),
  edit('read an open set as a whole path', 'held instanceof Set || ', ''),
  edit(
    'open undefined inside an open part',
    'held === undefined || held instanceof Set',
    'held instanceof Set',
  ),
  edit(
    'skip normalization inside open sets',
    '[...value].map(asHeld)',
    '[...value].map(Result.succeed)',
  ),
]
