/**
 * Faults put back for the drawn steps to find: a refused write stored as the
 * NULL SQL reads it as, a bound parameter whose null test has no type, and
 * steps that bind nothing.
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
  {
    name: 'a parameter is asked whether it is null with no type (#975)',
    edits: [
      {
        file: '../../metakit/src/sqlNull.ts',
        find: '${markUntyped(value)} IS NULL',
        replace: '${value} IS NULL',
      },
    ],
    tests,
  },
  {
    name: 'no step takes its literals as parameters',
    edits: [
      {
        file: './support/tortureRows.ts',
        find: 'return Option.some(slot)',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
]
