const tests = ['packages/metakit/test/sql-text-membership.test.ts']
export default [
  {
    name: 'the needle becomes a SQLite pattern with a byte limit',
    edits: [
      {
        file: '../src/sqlHas.ts',
        find: '${exactText(dialect, wellFormedSqlite(element))} = ${needle}',
        replace: '${element} GLOB ${needle}',
      },
    ],
    tests,
  },
  {
    name: 'a case-insensitive column decides list membership',
    edits: [
      {
        file: '../src/sqlHas.ts',
        find: '${exactText(dialect, wellFormedSqlite(element))}',
        replace: '${wellFormedSqlite(element)}',
      },
    ],
    tests,
  },
]
