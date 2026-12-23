/**
 * Decision 30 / B5 mutations: readers reading `rows.fold`, `mapRows` keeping
 * it, `countOfWritten` choosing the count fold, the table filing each fold
 * under its id, and the codec writing the id and rebuilding the descriptor.
 */
const tests = ['packages/metakit/test/rows-reading.test.ts']

export default [
  {
    name: 'evalNode ignores rows.fold',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: '  const result = rows.fold.evaluate(',
        replace:
          '  const result = ((_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown) => null)(',
      },
    ],
    tests,
  },
  {
    name: 'judgeNode ignores rows.fold',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'return rows.fold.judge(',
        replace:
          'return ((_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown) => null)(',
      },
    ],
    tests,
  },
  {
    name: 'residualizeNode ignores rows.fold',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'return rows.fold.judge(',
        replace:
          'return ((_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown) => rows)(',
      },
    ],
    tests,
  },
  {
    name: 'Node.mapRows swaps the fold',
    edits: [
      {
        file: '../src/nodeWalks.ts',
        find: "    where: option(body)(rows.where, 'where'),\n    value",
        replace:
          "    fold: { ...rows.fold },\n    where: option(body)(rows.where, 'where'),\n    value",
      },
    ],
    tests,
  },
  {
    name: 'countOfWritten keeps the keep fold',
    edits: [
      {
        file: '../src/abstract/lists.ts',
        find: '        fold: countFold,',
        replace: '        fold: list.fold,',
      },
    ],
    tests,
  },
  {
    name: 'the fold table files a fold under another id',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: '  min: minFold,\n  max: maxFold,',
        replace: '  min: maxFold,\n  max: minFold,',
      },
    ],
    tests,
  },
  {
    name: 'artifact encodeExpr writes the descriptor in place of its id',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: '                fold: rows.fold.id,',
        replace: '                fold: rows.fold as never,',
      },
    ],
    tests,
  },
  {
    name: 'artifact decode rebuilds another fold',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '          fold: folds[rows.fold],',
        replace: '                  fold: folds.every,',
      },
    ],
    tests,
  },
]
