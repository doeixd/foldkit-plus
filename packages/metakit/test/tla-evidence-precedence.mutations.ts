const tests = ['packages/metakit/test/tla-evidence-precedence.test.ts']

export default [
  {
    name: 'a cached proof supersedes a replayed refutation for one claim',
    edits: [
      {
        file: '../src/toolingObligations.ts',
        find: 'kinds: { negative: 2, evidence: 1, open: 0 }, evidence: 1',
        replace: 'kinds: { negative: 1, evidence: 2, open: 0 }, evidence: 1',
      },
    ],
    tests,
  },
  {
    name: 'a cache hit solves again before reporting reuse',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: 'if (Option.isSome(kept)) {',
        replace: 'if (Option.isSome(kept)) { yield* prove',
      },
    ],
    tests,
  },
  {
    name: 'a refuted arm loses its replay report',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: 'const witness = Option.map(replay, replayed => witnessReport(tag, m.stateSchema, replayed))',
        replace: 'const witness = Option.none()',
      },
    ],
    tests,
  },
]
