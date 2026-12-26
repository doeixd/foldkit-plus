/**
 * Which column a Drizzle join reads and how it compares its keys:
 * `pnpm mutate packages/metakit-drizzle/test/sql-text-enum-key.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/sql-text-enum-key.test.ts']

export default [
  {
    name: 'a text column with an enum is an enum of the database',
    edits: [
      {
        file: '../src/index.ts',
        find: "column.columnType.startsWith('PgEnum')",
        replace: "column.dataType === 'string enum'",
      },
    ],
    tests,
  },
  {
    name: 'two tables of one name in two schemas are one table',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: '(a.schema === undefined\n      ? b.schema === undefined\n      : b.schema !== undefined && sameIdent(a.schema, b.schema, dialect))',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a related row’s column is read from the outer table',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'read(scope, segments)',
        replace: 'read({ ...scope, table: root }, segments)',
      },
    ],
    tests,
  },
]
