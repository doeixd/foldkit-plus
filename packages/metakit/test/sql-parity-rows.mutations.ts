/**
 * Mutations proving `sql-parity-rows.test.ts` catches an untyped literal
 * parameter folded over related rows (`SUM($1)` on Postgres):
 *   `pnpm mutate packages/metakit/test/sql-parity-rows.mutations.ts`
 */
export default [
  {
    name: 'a literal folded over related rows is left untyped',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "observe === 'truth' || numericFold(rows.fold.id)\n              ? typedArm",
        replace: "observe === 'truth'\n              ? typedArm",
      },
    ],
    tests: ['packages/metakit/test/sql-parity-rows.test.ts'],
  },
]
