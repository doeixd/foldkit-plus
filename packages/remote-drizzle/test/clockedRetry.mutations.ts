/**
 * An unledgered pinned update sent again, its clock fields left out of the
 * retry comparison (#291), broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/clockedRetry.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/clockedRetry.test.ts']

export default [
  {
    name: 'a retry is compared on the time it was stamped with',
    edits: [{ file: '../src/index.ts', find: 'of.clocked.has(key) || ', replace: '' }],
    tests,
  },
  {
    name: 'a writer knows no field the Entity sets from the clock',
    edits: [
      { file: '../src/index.ts', find: "set.value.term === 'now' ? [field] : [],", replace: '[],' },
    ],
    tests,
  },
]
