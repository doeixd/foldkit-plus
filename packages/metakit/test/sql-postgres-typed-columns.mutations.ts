const tests = ['packages/metakit/test/sql-postgres-typed-columns.test.ts']

export default [
  {
    name: 'every Postgres parameter is cast from its value, a column or not',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "if (cast === undefined) return ['', '']",
        replace: "if (cast === undefined && dialect === 'sqlite') return ['', '']",
      },
    ],
    tests,
  },
  {
    name: 'a call over literals alone casts none of its parameters',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: 'sql.readsColumn ? sql : castValues(sql)',
        replace: 'sql',
      },
    ],
    tests,
  },
]
