/**
 * Mutation specification for `test/aggregates-readiness-soundness.test.ts`:
 * verifies each of the 4 High and 3 Medium soundness fixes is actively guarded.
 */
const tests = ['packages/metakit/test/aggregates-readiness-soundness.test.ts']

export default [
  {
    name: 'H1: skip checkSafeNumber validation in exactTotal',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: 'for (const value of values) checkSafeNumber(at, value)',
        replace: 'void values',
      },
    ],
    tests,
  },
  {
    name: 'H1: skip unsafe-integer check on running double sum in exactTotal',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: 'if (Number.isInteger(total) && !Number.isSafeInteger(total)) {',
        replace: 'if (false && Number.isInteger(total) && !Number.isSafeInteger(total)) {',
      },
    ],
    tests,
  },
  {
    name: 'H1: skip checkSafeNumber in contributionOf',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: 'return checkSafeNumber(`Rows.${foldNames[aggregate._tag]}`, value) as A',
        replace: 'return value as A',
      },
    ],
    tests,
  },
  {
    name: 'M1: skip post-render PARAMETER_LIMIT check in aggregatesSql',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: 'parameterRefusal(dialect, total,',
        replace: 'parameterRefusal(dialect, 0,',
      },
    ],
    tests,
  },
  {
    name: 'H2: ignore Each.depth in readiness checkStructural',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: 'const entry = relatedStack[relatedStack.length - 1 - depth]',
        replace: 'const entry = relatedStack[relatedStack.length - 1]',
      },
    ],
    tests,
  },
  {
    name: 'H3: treat wildcard "*" on HeldList as unconditionally bound',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: "const star = segments.indexOf('*')",
        replace: 'const star = -1',
      },
    ],
    tests,
  },
  {
    name: 'H4: ignore collected path ASTs in queryReadiness',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: 'Option.fromUndefinedOr(pathAsts.get(pathKey(segs)))',
        replace: 'Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'M2: skip symbol guard in queryReadiness',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: 'if (symbolEntry !== undefined) {',
        replace: 'if (false && symbolEntry !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'M3: skip reduce structural check in checkStructural',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: "if (fold === 'reduce') {",
        replace: "if (false && fold === 'reduce') {",
      },
    ],
    tests,
    survives:
      'lowerPredicate rejects rows.reduce without rewritePolicy before checkStructural runs; this guard keeps checkStructural aligned with sqlText.ts',
  },
]
