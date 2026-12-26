/**
 * What `pnpm mutate` makes of a time limit, broken in turn:
 * `pnpm mutate scripts/test/mutate.mutations.ts`
 */
const tests = ['scripts/test/mutate.test.ts']

export default [
  {
    name: 'a test stopped by its time limit is a kill',
    edits: [
      {
        file: '../mutate.mjs',
        find: "  if (result.byTimeOnly) return 'timed out'\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a run only its time limits failed is not run again',
    edits: [
      {
        file: '../mutate.mjs',
        find: 'once.byTimeOnly && baseline.flags !== PATIENT',
        replace: 'false',
      },
    ],
    tests,
  },
]
