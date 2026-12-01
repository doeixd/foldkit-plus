/**
 * W4 step C7's golden hashes, against changes to the canonical form made
 * without a domain bump, and a golden dropped:
 * `pnpm mutate packages/metakit/test/c7-golden.mutations.ts` checks that the
 * golden test fails for every one.
 */
const tests = ['packages/metakit/test/c7-golden.test.ts']

export default [
  {
    name: "an object's keys are written in insertion order",
    edits: [
      {
        file: '../src/hash.ts',
        find: '    for (const key of Object.keys(record).sort(byCodeUnits)) {',
        replace: '    for (const key of Object.keys(record)) {',
      },
    ],
    tests,
  },
  {
    name: 'the domain tag is left out of what is hashed',
    edits: [
      {
        file: '../src/hash.ts',
        find: '  Effect.fromResult(canonical([domain.tag, payload])).pipe(',
        replace: '  Effect.fromResult(canonical(payload)).pipe(',
      },
    ],
    tests,
  },
  {
    name: "a function's parameters are hashed in declaration order",
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: '  params: Object.entries(fn.params).sort(([a], [b]) => byCodeUnits(a, b)),',
        replace: '  params: Object.entries(fn.params),',
      },
    ],
    tests,
  },
  {
    name: "a machine's arms are hashed in declaration order",
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: '  Object.entries(machine.transitions).sort(([a], [b]) => byCodeUnits(a, b))',
        replace: '  Object.entries(machine.transitions)',
      },
    ],
    tests,
  },
  {
    name: 'a golden is dropped from the file',
    edits: [
      {
        file: './fixtures/golden-hashes.ts',
        find: "  'schema Int': {\n    hash: 'sha256:a46e12580ec611a6a0a01ac0e15c82c1af04856539cfce03247886b9d2171342',\n  },\n",
        replace: '',
      },
    ],
    tests,
  },
]
