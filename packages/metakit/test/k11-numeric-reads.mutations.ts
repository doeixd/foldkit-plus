const tests = ['packages/metakit/test/k11-numeric-reads.test.ts']

export default [
  {
    name: 'concrete path reads keep negative zero',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (value === undefined) return null\n  if (Object.is(value, -0)) return 0',
        replace: '  if (value === undefined) return null',
      },
    ],
    tests,
  },
  {
    name: 'known partial path reads keep negative zero',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'return raw ? found : Option.map(found, value => enterRead(value, path.forms, reads))',
        replace: 'return found',
      },
    ],
    tests,
  },
  {
    name: 'only integer operands trigger the safe result check',
    edits: [
      {
        file: '../src/ops/arith.ts',
        find: 'Number.isInteger(result) && !Number.isSafeInteger(result)',
        replace: 'args.every(Number.isSafeInteger) && !Number.isSafeInteger(result)',
      },
    ],
    tests,
  },
  {
    name: 'the prover refuses an unsafe Float64 result only of integer operands',
    edits: [
      {
        file: '../src/prove/lowerTerms.ts',
        find: 'z3.And(unsafeFp(result), fpInteger(result)),',
        replace: 'z3.And(unsafeFp(result), fpInteger(x), fpInteger(y)),',
      },
    ],
    tests: ['packages/metakit/test/phase1-gate.test.ts'],
  },
]
