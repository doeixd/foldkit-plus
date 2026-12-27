/**
 * Whether the readers are held together, and a union's choice to its rule.
 * `pnpm mutate packages/metakit/test/place-answers.mutations.ts`
 */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/place-answers.test.ts'],
})

export default [
  mutation(
    'a record that leaves a part out stands beside one that takes it whole',
    'placeChoice',
    'filter(taking, ({ how }) => how.as >= best)',
    'taking',
  ),
  mutation(
    'two records that read a value apart are not told apart',
    'storeChoice',
    'if (near.length === 0 && some(readAs, read => !same(read, readAs[0]))) return refuseApart()',
    '',
  ),
  mutation(
    'a value held alike is made again of what a term reads',
    'placeReading',
    'movesAsHeld(mine, place) ?',
    'false ?',
  ),
  mutation(
    'a step holds an undescribed value as it is read, and a page as it is held',
    'placeReading',
    'if (entry?.whole === true && entry.of === mine) {',
    'if (false) {',
  ),
]
