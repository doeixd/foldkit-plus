const dropUpdate = (source: string, find: string, sameRank: string) => ({
  name: `${source} leaves the changed value to the move`,
  edits: [{ file: '../src/keptDelta.ts', find, replace: `if (${sameRank}) ${find}` }],
  tests: ['packages/metakit/test/kept-deltas.test.ts'],
})

export default [
  dropUpdate(
    'diffTables',
    'deltas.push(updatedDelta(k, prevRow, row))',
    'rankOf(current, ord) === i',
  ),
  dropUpdate(
    'deltasFromObserved',
    'deltas.push(updatedDelta(key, beforeRow, afterRow))',
    'rankOf(working, curOrd) === afterRank',
  ),
]
