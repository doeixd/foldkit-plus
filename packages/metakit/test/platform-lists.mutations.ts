/** `pnpm mutate packages/metakit/test/platform-lists.mutations.ts`. */
const tests = ['packages/metakit/test/platform-lists.test.ts']

export default [
  {
    name: 'a patch builds a set through the caller iterator',
    edits: [
      {
        file: '../src/platform.ts',
        find: 'for (let i = 0; i < rows.length; i++) setAdd(set, rows[i])',
        replace: 'for (const row of rows) setAdd(set, row)',
      },
    ],
    tests,
  },
  {
    name: 'a list of the platform is copied by a method it does not have',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'next ??= listOf(items)\n    next[at] = kept',
        replace: 'next ??= (items as unknown as Array<unknown>).slice()\n    next[at] = kept',
      },
    ],
    tests,
  },
  {
    name: 'the members of a set are stored as they were given',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'setHold(next === items ? source : next, previous)',
        replace: 'setHold(value, previous)',
      },
    ],
    tests,
  },
]
