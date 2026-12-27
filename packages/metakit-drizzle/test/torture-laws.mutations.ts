/**
 * Faults put back for the drawn laws to find: a fold that answers over a row its
 * body refuses, text written into the statement in place of its parameter, and
 * a constant given where a link reaches no row.
 * `pnpm mutate packages/metakit-drizzle/test/torture-laws.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/torture-laws.test.ts']

export default [
  {
    name: 'a fold answers over a row its body refuses',
    edits: [
      {
        file: '../../metakit/src/aggregatesSql.ts',
        find: 'if (refusal.length === 0) {',
        replace: 'if (refusal.length >= 0) {',
      },
    ],
    tests,
  },
  {
    name: 'an exists of no row at all is answered as one of a row with nothing related',
    edits: [
      {
        file: '../../metakit/src/sqlRelatedRows.ts',
        find: ' THEN ${sqlBool(dialect, decided)} END)',
        replace: ' THEN ${sqlBool(dialect, decided)} ELSE ${sqlBool(dialect, !decided)} END)',
      },
    ],
    tests,
  },
  {
    name: 'no related rows and no row to ask of are one status',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: '(SELECT COALESCE(MAX("v"), 0) FROM ',
        replace: '(SELECT MAX("v") FROM ',
      },
    ],
    tests,
  },
  {
    name: 'a text is written into the statement',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'if (options.inline) return',
        replace: "if (options.inline || typeof value === 'string') return",
      },
    ],
    tests,
  },
  {
    name: 'the parts are added as doubles',
    edits: [
      {
        file: 'torture-laws.test.ts',
        find: 'parts.reduce((sum, part) => sum + BigInt(part), 0n) === BigInt(whole)',
        replace: 'parts.reduce((sum, part) => sum + part, 0) === whole',
      },
    ],
    tests,
  },
]
