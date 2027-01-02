const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/keptFolds.ts', find, replace }],
  tests: ['packages/metakit/test/kept-tally-retraction.test.ts'],
})

export default [
  change(
    'an update keeps the contribution of a row that stopped deciding',
    'tally.contributors.remove(key)',
    'tally.contributors',
  ),
  change(
    'removing a row leaves its contribution',
    'contributors: contributors.remove(key)',
    'contributors',
  ),
  change(
    'an update evaluates the old row instead of its replacement',
    'Updated: ({ key, after }) => put(key, after)',
    'Updated: ({ key, before }) => put(key, before)',
  ),
  change(
    'a moved refusal keeps its old order',
    'refusals: moveAuxKey(refusals, key, newOrd!)',
    'refusals',
  ),
  change(
    'a passing replacement leaves the earlier refusal',
    'removeAuxKey(tally.refusals, key)',
    'tally.refusals',
  ),
]
