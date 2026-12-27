/**
 * How many small terms are left out.
 * `pnpm mutate packages/metakit/test/small-terms-placed.mutations.ts`
 */
export default [
  {
    name: 'every read of a whole place is dropped',
    edits: [
      {
        file: './support/smallTerms.ts',
        find: '  if (Option.isNone(read)) return []\n',
        replace: '  if (Option.isNone(read) || inner.length === 0) return []\n',
      },
    ],
    tests: ['packages/metakit/test/small-terms-placed.test.ts'],
  },
]
