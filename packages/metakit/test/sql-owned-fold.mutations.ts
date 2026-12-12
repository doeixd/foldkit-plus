const tests = ['packages/metakit/test/sql-owned-fold.test.ts']

export default [
  {
    name: 'SQL lowers a fold with a reading of its own as the kernel fold of its name',
    edits: [
      {
        file: '../src/sqlRelatedRows.ts',
        find: '        Node.ownerOf(rows.fold),',
        replace: '        Option.none<string>(),',
      },
    ],
    tests,
  },
]
