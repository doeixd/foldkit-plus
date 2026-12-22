/**
 * Which column a Drizzle join reads and how it compares its keys:
 * `pnpm mutate packages/metakit/test/sql-text-enum-key.mutations.ts`.
 */
const tests = ['packages/metakit/test/sql-text-enum-key.test.ts']

export default [
  {
    name: 'a text column with an enum is a text key',
    edits: [
      {
        file: '../src/drizzleColumns.ts',
        find: "is(chunk, Column) && chunk.dataType === 'string'\n",
        replace: "is(chunk, Column) && ['string', 'string enum'].includes(chunk.dataType)\n",
      },
    ],
    tests,
  },
  {
    name: 'two tables of one name in two schemas are two tables',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'related.table === table || sameIdent(relTableName, outerName, options.dialect)',
        replace: 'related.table === table',
      },
    ],
    tests,
  },
  {
    name: 'a related row’s column is read from the outer table',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'columnOf(getTableColumns(entry.rel.table), name)',
        replace: 'columnOf(columns, name)',
      },
    ],
    tests,
  },
]
