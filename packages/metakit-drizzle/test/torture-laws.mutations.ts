/**
 * Faults put back for the drawn laws to find: a fold that answers over a row its
 * body refuses, and text written into the statement in place of its parameter.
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
]
