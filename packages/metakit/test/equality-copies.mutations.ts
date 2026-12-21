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
        find: '  same(plainHeld(value), plainHeld(start))',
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
  {
    name: "a declared set's hold keeps the held set by identity",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'prev instanceof Set && sameStored(prev, next) ? prev : next',
        replace: 'prev instanceof Set && Object.is(prev, next) ? prev : next',
      },
    ],
    tests,
  },
  {
    name: "a declared set's hold asks the language's equality, not the stored one",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: "import { sameStored } from './storedSame.js'",
        replace: "import { same as sameStored } from './nodeText.js'",
      },
    ],
    tests,
  },
  {
    name: "a set declaration's write keeps the held set by identity",
    edits: [
      {
        file: '../src/setHeld.ts',
        find: 'current => sameStored(option ? readable(current) : current, built)',
        replace: 'current => Object.is(option ? readable(current) : current, built)',
      },
    ],
    tests,
  },
  {
    name: "sameStored leaves a set to Effect's Equal, which reads -0 in a member as 0",
    edits: [
      {
        file: '../src/storedSame.ts',
        find: '    return x instanceof Set && y instanceof Set && x.size === y.size && sameMembers(x, y)',
        replace: '    return Equal.equals(x, y)',
      },
    ],
    tests,
  },
]
