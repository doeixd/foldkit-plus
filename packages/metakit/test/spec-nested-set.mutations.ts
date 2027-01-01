const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-nested-set.test.ts'],
})

const snapshot = 'new Set(Array.from(members).map(member))'

export default [
  edit(
    'copy members while the set iterator is live',
    snapshot,
    'new Set(Array.from(members, member))',
  ),
  edit('copy a stored set as a record', snapshot, '{}'),
  edit('share a stored set with the caller', snapshot, 'value'),
  edit('share mutable set members with the caller', snapshot, 'new Set(members)'),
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
