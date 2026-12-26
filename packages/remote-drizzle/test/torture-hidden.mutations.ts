/**
 * Ways to tell a reader of what they may not see, for the drawn pairs to find:
 * a cursor placed by a hidden row, in a query and in a relation, and a
 * subscriber sent a patch for a row nothing of which moved in their sight.
 * `pnpm mutate packages/remote-drizzle/test/torture-hidden.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/torture-hidden.test.ts']

export default [
  {
    name: 'a query cursor is placed by a row its reader may not see',
    edits: [
      {
        file: '../src/index.ts',
        find: 'baseWhere === undefined ? eq(id, cursorId) : and(baseWhere, eq(id, cursorId))',
        replace: 'eq(id, cursorId)',
      },
    ],
    tests,
  },
  {
    name: 'a relation cursor is placed by a child its reader may not see',
    edits: [
      {
        file: '../src/index.ts',
        find: '                  among(side.parent, parentKeys),\n                  ...shown,\n',
        replace: '                  among(side.parent, parentKeys),\n',
      },
    ],
    tests,
  },
  {
    name: 'a subscriber is patched for every row the log names',
    edits: [
      {
        file: '../src/poll.ts',
        find: '                field => !Equal.equals(before?.[field], values[field]),\n',
        replace: '                () => true,\n',
      },
    ],
    tests,
  },
]
