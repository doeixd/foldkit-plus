/**
 * Mutations of one writer per part of the model (`Machine.make` refusing a
 * parent's write inside a placed child's part).
 *   `pnpm mutate packages/metakit/test/one-writer.mutations.ts`
 */
const tests = ['packages/metakit/test/one-writer.test.ts']
const file = '../src/machineMake.ts'

export default [
  {
    name: "a parent's write inside a child is not refused",
    edits: [{ file, find: '  oneWriter(arms)\n', replace: '' }],
    tests,
  },
  {
    name: 'a child replaced whole is refused as a write inside it',
    edits: [
      {
        file,
        find: '          (write.target.length > place.at.length ||',
        replace: '          (write.target.length >= place.at.length ||',
      },
    ],
    tests,
  },
  {
    name: "a patch of a row machine's rows is the parent's",
    edits: [
      { file, find: "rows.fold.id === 'patch' || patchesRows", replace: 'false || patchesRows' },
    ],
    tests,
  },
  {
    name: 'adding or removing rows is refused as a write inside them',
    edits: [
      { file, find: "rows.fold.id === 'patch' || patchesRows", replace: 'true || patchesRows' },
    ],
    tests,
  },
  {
    name: "a child's own arm is refused at its own place",
    edits: [
      {
        file,
        find: 'mine => mine.machine === place.machine && sameAt(mine.at, place.at)',
        replace: 'mine => mine.machine === place.machine && mine.at.length < 0',
      },
    ],
    tests,
  },
]
