/**
 * How a guarded write compares the revision it expects, broken in turn:
 * `pnpm mutate packages/guard/test/jsonRevision.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/guard/test/jsonRevision.test.ts']

export default [
  {
    name: 'stored values are compared as text',
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: 'StoredRow.same(before.get(field), revision)',
        replace: '(JSON.stringify(before.get(field)) === JSON.stringify(revision))',
      },
    ],
    tests,
  },
  {
    name: 'every stored value is the same one',
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: 'StoredRow.same(before.get(field), revision)',
        replace: 'true',
      },
    ],
    tests,
  },
]
