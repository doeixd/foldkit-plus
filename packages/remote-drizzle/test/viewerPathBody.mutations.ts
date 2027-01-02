/**
 * A path from the viewer in a query body, compiled to SQL, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/viewerPathBody.mutations.ts`.
 * The relational conformance cases run it on SQLite and on PGlite.
 */
const tests = ['packages/remote-drizzle/test/conformance.test.ts']
const file = '../src/compile.ts'
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: "the viewer's row is read whoever may see it",
    edits: [
      {
        file: '../src/target.ts',
        find: 'opened(target, start, visibleIn(target, owner, query))',
        replace: 'opened(target, start, Option.none())',
      },
    ],
    tests,
  },
  edit(
    'the path starts at the judged row',
    'ViewerPath: ({ viewer }) => reachedTable(target, viewer.identity, query),',
    'ViewerPath: () => target,',
  ),
  {
    name: "the viewer's table's visibility is not resolved",
    edits: [
      {
        file: '../../entity/src/expr/query.ts',
        find: 'ViewerPath: ({ viewer }) => [viewer.identity, ...through],',
        replace: 'ViewerPath: () => through,',
      },
    ],
    tests,
  },
  {
    name: 'the path follows none of its relations from the viewer',
    edits: [
      {
        file: '../src/render.ts',
        find: 'hopsFrom(entity, path.slice(0, -1), query),',
        replace: '[],',
      },
    ],
    tests,
  },
]
