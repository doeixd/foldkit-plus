const file = '../src/toolingObligations.ts'
const tests = ['packages/metakit/test/tooling-obligations-evidence.test.ts']

export default [
  {
    name: 'the last record for a claim wins (#854)',
    edits: [
      {
        file,
        find: 'byKey.set(key, held === undefined ? claim : combineEvidence(held, claim))',
        replace: 'byKey.set(key, claim)',
      },
    ],
    tests,
  },
  {
    name: 'a proof outranks a refutation',
    edits: [{ file, find: 'Refuted: () => 8,', replace: 'Refuted: () => 3,' }],
    tests,
  },
  {
    name: 'a failed test stands with a passed one',
    edits: [{ file, find: '(passed ? 3 : 7)', replace: '(passed ? 3 : 3)' }],
    tests,
  },
  {
    name: 'a passed test outranks a proof',
    edits: [{ file, find: 'Proven: () => 4,', replace: 'Proven: () => 2,' }],
    tests,
  },
  {
    name: 'an unknown outranks a trust',
    edits: [{ file, find: 'Trusted: () => 2,', replace: 'Trusted: () => 0,' }],
    tests,
  },
  {
    name: 'an allowed unknown stands with one a run may not leave open',
    edits: [
      {
        file,
        find: '(Option.isNone(allowedReason) ? 1 : 0)',
        replace: '(Option.isNone(allowedReason) ? 1 : 1)',
      },
    ],
    tests,
  },
  {
    name: 'of two equal answers the one held stays',
    edits: [
      {
        file,
        find: 'standing(next.status) >= standing(held.status) ? next : held',
        replace: 'standing(next.status) > standing(held.status) ? next : held',
      },
    ],
    tests,
  },
]
