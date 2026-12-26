/**
 * The mark that deletes a key: `pnpm mutate packages/metakit/test/absent-mark.mutations.ts`.
 */
const tests = ['packages/metakit/test/absent-mark.test.ts']

export default [
  {
    name: 'the mark is a registered symbol, which decoded data can spell',
    edits: [
      {
        file: '../src/absent.ts',
        find: "Symbol('metakit/Absent')",
        replace: "Symbol.for('metakit/Absent')",
      },
    ],
    tests,
  },
  {
    name: 'a host can send the mark',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: "    case WIRE_UNDEFINED_ID:\n      return hasExactKeys(record, ['_id']) ? ok(undefined)",
        replace:
          "    case 'metakit/Absent':\n    case WIRE_UNDEFINED_ID:\n      return hasExactKeys(record, ['_id']) ? ok(undefined)",
      },
    ],
    tests,
  },
]
