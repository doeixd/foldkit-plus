const tests = ['packages/metakit/test/facts-false-replayed.test.ts']

export default [
  {
    name: 'publish a fact-only refutation from Expr.judge',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: "return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))",
        replace: 'return knownVerdict(value)',
      },
    ],
    tests,
  },
  {
    name: 'report overlap from facts alone',
    edits: [
      {
        file: '../src/footprintApart.ts',
        find: "return unknownImprecise('facts establish overlap only over their approximation')",
        replace: 'return meetsFalse',
      },
    ],
    tests,
  },
]
