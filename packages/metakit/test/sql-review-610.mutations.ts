/**
 * Review of #610: SQL lowering parity.
 * `pnpm mutate packages/metakit/test/sql-review-610.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/sql-bind-order.test.ts',
  'packages/metakit/test/sql-int4-neg.test.ts',
]

export default [
  {
    name: 'Postgres negates an integer operand without widening it',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: '        ? q`(CAST((- ${widened}) AS bigint))`',
        replace: '        ? q`(- ${operand})`',
      },
    ],
    tests,
  },
  {
    name: 'a related aggregate binds its filter before its value',
    edits: [
      {
        file: '../src/sqlRenderer.ts',
        find: '          body(piece.value),\n          body(piece.where),\n',
        replace:
          '          ...(([where, value]) => [value, where])([body(piece.where), body(piece.value)]),\n',
      },
    ],
    tests,
  },
  {
    name: 'a related reduce binds its filter before its aggregate',
    edits: [
      {
        file: '../src/sqlRenderer.ts',
        find: '          body(piece.value),\n          body(piece.where),\n',
        replace: '          held[1],\n          held[0],\n',
      },
      {
        file: '../src/sqlRenderer.ts',
        find: '        const parts = Result.all([\n',
        replace:
          '        const held = [body(piece.where), body(piece.value)]\n        const parts = Result.all([\n',
      },
    ],
    tests: ['packages/metakit-drizzle/test/foreign.test.ts'],
  },
]
