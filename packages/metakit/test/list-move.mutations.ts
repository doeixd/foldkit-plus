const tests = ['packages/metakit/test/list-move.test.ts']
export default [
  {
    name: 'entry keys stay at their former positions',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: 'filled(order.length, i => keys[order[i]!])',
        replace: 'keys',
      },
    ],
    tests,
  },
  {
    name: 'move rebuilds explicit keys in the original order',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: "if (reader.kind === 'entries') return reader.reorder(held, order)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'move drops a derived index',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'return editTable(reader, () => reader.rebuild(held, reordered()))',
        replace: 'return reordered()',
      },
    ],
    tests,
  },
  {
    name: 'move accepts a partial list',
    edits: [{ file: '../src/ops/arrOps.ts', find: 'if (isPart(held))', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'move reads array positions again',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'isTable(held) ? listRows(held)! : listOf(held)',
        replace: 'listRows(held)!',
      },
    ],
    tests,
  },
]
