/** `pnpm mutate packages/metakit/test/platform-lists.mutations.ts`. */
const tests = ['packages/metakit/test/platform-lists.test.ts']

export default [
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
        find: 'setHold(next === items ? value : next, previous)',
        replace: 'setHold(value, previous)',
      },
    ],
    tests,
  },
]
