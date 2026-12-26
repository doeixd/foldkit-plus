/**
 * Ways a page loses or repeats a row, for the walks to find: the rows without a
 * value left out after a cursor that has one, and a relation's cursor placed by
 * the row another parent joins to it.
 * `pnpm mutate packages/remote-drizzle/test/torture-pages.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/torture-pages.test.ts']

export default [
  {
    name: 'the rows without a value are lost after a cursor with one',
    edits: [
      {
        file: '../src/cursor.ts',
        find: 'return forward === last ? or(beyond, isNull(key))! : beyond',
        replace: 'return beyond',
      },
    ],
    tests,
  },
  {
    name: "a relation's cursor is placed by any parent's row",
    edits: [
      {
        file: '../src/index.ts',
        find: '                  inArray(side.parent, parentKeys),\n                  ...shown,\n',
        replace: '                  ...shown,\n',
      },
    ],
    tests,
  },
]
