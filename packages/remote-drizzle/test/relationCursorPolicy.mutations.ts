/**
 * A relation cursor placed under the relation's policy (#290), broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/relationCursorPolicy.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/relationCursorPolicy.test.ts']
const source = '../src/index.ts'

export default [
  {
    name: 'a relation cursor is looked up under the Read rule alone',
    edits: [
      {
        file: source,
        find: 'pointsAny(side.parent, parentKeys), ...shown)',
        replace: 'pointsAny(side.parent, parentKeys), shown[0], shown[2])',
      },
    ],
    tests,
  },
  {
    name: 'a relation cursor is placed by any parent that has the child',
    edits: [
      {
        file: source,
        find: 'pointsAny(side.parent, parentKeys), ...shown)',
        replace: '...shown)',
      },
    ],
    tests,
  },
  {
    name: 'a relation cursor is placed by a child the relation leaves out',
    edits: [
      {
        file: source,
        find: 'pointsAny(side.parent, parentKeys), ...shown)',
        replace: 'pointsAny(side.parent, parentKeys), shown[1], shown[2])',
      },
    ],
    tests,
  },
  {
    name: 'a through relation cursor is looked up without its target joined',
    edits: [
      {
        file: source,
        find: 'parentKeys), ...shown),\n                innerJoin: side.join,',
        replace: 'parentKeys), ...shown),',
      },
    ],
    tests,
  },
]
