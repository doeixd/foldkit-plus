/**
 * Decision 30 / B3(a) mutations: readers reading `rows.reading`, `mapRows`
 * and `countOfWritten` copying it, and the codec keeping it off the wire
 * while rebuilding it on decode.
 */
const tests = ['packages/metakit/test/rows-reading.test.ts']

export default [
  {
    name: 'evalNode ignores rows.reading',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: `    Rows: rows =>
      rows.reading.evaluate(
        rows,
        evalNode(Node.rowsSource(rows.over), env, foreign),
        env,
        (node, each) => evalNode(node, each, foreign),
        foreign,
      ),`,
        replace: '    Rows: () => null,',
      },
    ],
    tests,
  },
  {
    name: 'judgeNode ignores rows.reading',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: `    Rows: rows =>
      rows.reading.judge(`,
        replace: `    Rows: rows => ((_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown) => null)(`,
      },
    ],
    tests,
  },
  {
    name: 'residualizeNode ignores rows.reading',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: `      Rows: rows =>
        rows.reading.judge(`,
        replace: `      Rows: rows => ((_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown) => rows)(`,
      },
    ],
    tests,
  },
  {
    name: 'Node.mapRows drops rows.reading',
    edits: [
      {
        file: '../src/node.ts',
        find: '    reading: rows.reading,',
        replace:
          '    reading: { evaluate: () => null, judge: (_r, _e, reader) => reader.value(null) },',
      },
    ],
    tests,
  },
  {
    name: 'countOfWritten drops list.reading',
    edits: [
      {
        file: '../src/abstract/lists.ts',
        find: '        reading: list.reading,',
        replace:
          '        reading: { evaluate: () => null, judge: (_r, _e, reader) => reader.value(null) },',
      },
    ],
    tests,
  },
  {
    name: 'artifact encodeExpr leaks reading into the wire node',
    edits: [
      {
        file: '../src/artifactEncode.ts',
        find: `                  : { op: { id: rows.op.id, version: rows.op.version } }),
              }`,
        replace: `                  : { op: { id: rows.op.id, version: rows.op.version } }),
                reading: rows.reading,
              }`,
      },
    ],
    tests,
  },
  {
    name: 'artifact decode does not attach rowsReading',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: `                return rowsNode({
                  fold: rows.fold,`,
        replace: `                return Node.Rows({
                  reading: { evaluate: () => null, judge: (_r, _e, reader) => reader.value(null) },
                  fold: rows.fold,`,
      },
    ],
    tests,
  },
]
