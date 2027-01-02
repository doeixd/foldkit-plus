const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/transitionCommutes.ts', find, replace }],
  tests: ['packages/metakit/test/pairs-option-field.test.ts'],
})

export default [
  edit(
    'commutativity misses a guard read by the second arm',
    '[x, writesX, y],\n    [y, writesY, x],',
    '[x, writesX, y],',
  ),
  edit(
    'idempotence ignores writes that disable the guard',
    'const met = meetsAny(stateReads(x, writes), x.writes.flatMap(writtenPaths))',
    'const met = meetsAny([], x.writes.flatMap(writtenPaths))',
  ),
  edit(
    'commutativity mistakes a disjoint write for a guard conflict',
    'meetsAny(stateReads(reader, readsByWay), writer.writes.flatMap(writtenPaths))',
    'meetsAny(stateReads(reader, readsByWay), [[]])',
  ),
  edit(
    'idempotence declines a stable guard',
    'meetsAny(stateReads(x, writes), x.writes.flatMap(writtenPaths))',
    'meetsAny(stateReads(x, writes), [[]])',
  ),
]
