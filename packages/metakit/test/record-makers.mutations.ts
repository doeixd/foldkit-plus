/** Mutations of the makers of a record: `pnpm mutate packages/metakit/test/record-makers.mutations.ts`.
 * The list itself is held by its text, which no mutation in memory reaches. */
const tests = ['packages/metakit/test/record-makers.test.ts']

export default [
  {
    name: 'a child placed over a list stores a null for a key its input left out',
    edits: [
      {
        file: '../src/machineEachInput.ts',
        find: '.filter(Boolean).length > 1',
        replace: '.filter(Boolean).length > 9',
      },
    ],
    tests,
  },
]
