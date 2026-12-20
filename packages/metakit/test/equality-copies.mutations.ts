/**
 * Each reader that compares two values given back an identity test in place of
 * the kernel (#893): `pnpm mutate packages/metakit/test/equality-copies.mutations.ts`.
 */
const tests = ['packages/metakit/test/equality-copies.test.ts']

export default [
  {
    name: 'Machine.compose decides a child reset by identity',
    edits: [
      {
        file: '../src/machineMake.ts',
        find: '  sameAnswer(plainHeld(value), plainHeld(start))',
        replace: '  Object.is(plainHeld(value), plainHeld(start))',
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates asks whether before is observed by identity',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: '    if (!tooMany && !distinct.some(d => sameAnswer(d, leaf.beforeVal))) {',
        replace: '    if (!tooMany && !distinct.some(d => Object.is(d, leaf.beforeVal))) {',
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates dedupes observed values by identity',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: '      if (!distinct.some(d => sameAnswer(d, v))) {',
        replace: '      if (!distinct.some(d => Object.is(d, v))) {',
      },
    ],
    tests,
  },
  {
    name: 'answersAgree compares a Value by identity',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: "    Value: ({ value }) => actual._tag === 'Value' && sameAnswer(value, actual.value),",
        replace:
          "    Value: ({ value }) => actual._tag === 'Value' && Object.is(value, actual.value),",
      },
    ],
    tests: [...tests, 'packages/metakit/test/host-batch-security.test.ts'],
  },
]
