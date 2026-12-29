const tests = ['packages/metakit/test/declared-emits-proof.test.ts']

export default [
  {
    name: 'proof assumes even an ordinary step stores records under the contract',
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: "['state'],\n            false,",
        replace: "['state'],\n            true,",
      },
    ],
    tests,
  },
  {
    name: 'proof discards the counterexample when an emitted record violates its declaration',
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: 'return leavesDomain(rec)',
        replace: 'return false',
      },
    ],
    tests,
  },
]
