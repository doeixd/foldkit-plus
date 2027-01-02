const tests = ['packages/metakit/test/declared-emits-proof.test.ts']

export default [
  {
    name: 'proof uses the target contract to place a record emitted under another declaration',
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: 'actual !== undefined && actual.schema.ast !== target.ast',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'proof compares the raw literal instead of the placed record',
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: 'declaredCheck(declaredSchema)(placed)',
        replace: 'declaredCheck(declaredSchema)(raw)',
      },
    ],
    tests,
  },
  {
    name: 'proof assumes even an ordinary step stores records under the contract',
    edits: [
      {
        file: '../src/prove/implementsEmits.ts',
        find: "['state'],\n            actual === undefined ? 'emitted' : 'placed',",
        replace: "['state'],\n            'placed',",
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
