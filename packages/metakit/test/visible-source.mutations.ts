const tests = ['packages/metakit/test/visible-source.test.ts']
const file = '../src/journalVisibleKept.ts'

export default [
  {
    name: 'a refused source initializes an empty table',
    edits: [
      {
        file,
        find: 'if (!isTable(col)) return undefined',
        replace: 'if (!isTable(col)) return initPipeline(b.pipeline, [], state)',
      },
    ],
    tests,
  },
  {
    name: 'a missing source gives the count of an empty list',
    edits: [
      {
        file,
        find: 'evalNode(nodeOf(specs[k]!.expr), state, foreign, reads)',
        replace: 'evalNode(nodeOf(specs[k]!.expr), state, foreign, reads) ?? 0',
      },
    ],
    tests: [...tests, 'packages/metakit/test/item67-visible.test.ts'],
  },
  {
    name: 'fresh evaluation asks for the refused source again',
    edits: [
      {
        file,
        find: 'evalNode(nodeOf(specs[k]!.expr), state, foreign, reads)',
        replace: 'evalNode(nodeOf(specs[k]!.expr), state, foreign)',
      },
    ],
    tests,
  },
]
