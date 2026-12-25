/**
 * A fault put back for the drawn steps to find: a refused write stored as the
 * NULL SQL reads it as.
 * `pnpm mutate packages/metakit-drizzle/test/torture-steps.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-steps.test.ts']

export default [
  {
    name: 'an UPDATE stores the NULL of a refused write',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '  refused.length === 0\n    ? when',
        replace: '  true\n    ? when',
      },
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: "lowerAt(term, 'value', refused.length > 0)",
        replace: "lowerAt(term, 'value', false)",
      },
    ],
    tests,
  },
]
