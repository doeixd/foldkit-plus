/**
 * What a statement binds (#719). The types are held by `tsc` over the test's
 * `expectTypeOf`; these mutations bend what is bound at run time.
 * `pnpm mutate packages/metakit/test/sql-719-params.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-719-params.test.ts'

export default [
  {
    name: 'a whereId key is bound without the check a literal passes',
    edits: [
      {
        file: '../src/sql.ts',
        find: "Result.map(literal(value), bound => [SqlPiece.Text({ text: ' = ' }), ...bound])",
        replace: "Result.succeed([SqlPiece.Text({ text: ' = ' }), SqlPiece.Value({ value })])",
      },
    ],
    tests: [test],
  },
  {
    name: 'SQLite is handed a boolean',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "  if (typeof value === 'boolean') return value ? 1 : 0\n",
        replace: '',
      },
    ],
    tests: [test],
  },
]
