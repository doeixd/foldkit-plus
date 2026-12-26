/**
 * Refusals taken away for the declined shapes to miss: two columns
 * compared though their kind is not known, and a key of an open record read as a column.
 * `pnpm mutate packages/metakit-drizzle/test/torture-declined.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-declined.test.ts']

export default [
  {
    name: 'columns of a kind not known are compared as they stand',
    edits: [
      {
        file: '../../metakit/src/sqlOperandKinds.ts',
        find: "if (!kinds.has('unknown') && kinds.size <= 1)",
        replace: 'if (kinds.size <= 1)',
      },
    ],
    tests,
  },
  {
    name: 'a key of an open record is read as a column',
    edits: [
      {
        file: '../../metakit/src/sqlPresence.ts',
        find: '      if (open.has(above)) {',
        replace: '      if (open.has(above) && false) {',
      },
    ],
    tests,
  },
]
