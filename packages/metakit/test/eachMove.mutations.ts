const tests = ['packages/metakit/test/eachMove.test.ts']

export default [
  {
    name: 'Machine.each skips key field validation',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'if (Option.isNone(keyProp)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'arr.move allocates a new array when element is already at target index',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: 'return every(order, (from, to) => from === to) ? undefined : order',
        replace: 'return order',
      },
    ],
    tests,
  },
  {
    name: 'writeProperties.move drops idempotent claim',
    edits: [
      {
        file: '../src/ops/ways.ts',
        find: "move: { commutes: {}, idempotent: 'always' },",
        replace: 'move: { commutes: {} },',
      },
    ],
    tests,
  },
  {
    name: 'each accepts a key field that carries a transformation',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'if (unwrapped.encoding !== undefined) return false',
        replace: '',
      },
    ],
    tests,
  },
]
