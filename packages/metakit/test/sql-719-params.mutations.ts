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
        file: '../src/sqlPipeline.ts',
        find: 'Result.map(\n                  literal(value),',
        replace:
          "Result.map(\n                  Result.succeed([{ _tag: 'Value' as const, value }]),",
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
