/**
 * Mutation proving the overflow tests catch an infinite end being widened:
 *   `pnpm mutate packages/metakit/test/abstract-interval-overflow.mutations.ts`
 */
export default [
  {
    name: 'a product that overflows to infinity is widened by an infinite ulp into an empty interval',
    edits: [
      {
        file: '../src/abstract/interval.ts',
        find: '!Number.isFinite(end) || (end === 0 && factors.includes(0)) ? 0 : ulp(end)',
        replace: '(end === 0 && factors.includes(0)) ? 0 : ulp(end)',
      },
    ],
    tests: ['packages/metakit/test/abstract-interval-overflow.test.ts'],
  },
]
