/**
 * What `pnpm mutate` makes of a time limit and of a run cut off, broken in turn:
 * `pnpm mutate scripts/test/mutate.mutations.ts`
 */
const tests = ['scripts/test/mutate.test.ts']

export default [
  {
    name: 'a run ended from outside is one that applied nothing',
    edits: [
      {
        file: '../mutate.mjs',
        find: "  if (result.unreported && !result.stopped) return 'cut off'\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an unmutated run ended from outside is one that collected nothing',
    edits: [
      {
        file: '../mutate.mjs',
        find: 'const counts = baseline.unreported',
        replace: 'const counts = false',
      },
    ],
    tests,
  },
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
    name: 'a red unmutated run does not name what failed',
    edits: [{ file: '../mutate.mjs', find: '? faults.slice(0, 10)', replace: '? []' }],
    tests,
  },
  {
    name: 'an error outside a test is not printed for a red unmutated run',
    edits: [{ file: '../mutate.mjs', find: "      '--reporter=default',\n", replace: '' }],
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
