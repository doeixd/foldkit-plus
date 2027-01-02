const tests = ['packages/metakit/test/foreign-symbol-equality.test.ts']

export default [
  {
    name: 'judge foreign results outside the declared field comparison',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'readOperands(op, walk,',
        replace: 'readOperands(op, reading(true),',
      },
    ],
    tests,
  },
  {
    name: 'erase symbol declarations when residualizing a foreign result',
    edits: [
      {
        file: '../src/unheld.ts',
        find: "if (typeof key === 'symbol' && !isRelationSlot(key)) onPart?.('symbol')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'read the result outside the comparison that declared its symbol fields',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'readBy(op.result.ast, result, shape)',
        replace: 'readBy(op.result.ast, result)',
      },
    ],
    tests,
  },
  {
    name: 'discard the prepared reader snapshot at a foreign call',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'applyForeign(op, values, foreign, frameOf(foreign, reads))',
        replace: 'applyForeign(op, values, foreign)',
      },
    ],
    tests,
  },
]
