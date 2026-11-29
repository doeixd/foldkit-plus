const tests = ['packages/metakit/test/language.test.ts']

export default [
  {
    name: 'LanguageSql.sql skips missing lowering check',
    edits: [
      {
        file: '../src/language/sql.ts',
        find: 'if (entries?.get(key)?.[dialect] === undefined)',
        replace: 'if (false && entries?.get(key)?.[dialect] === undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Language.describe returns empty list',
    edits: [
      {
        file: '../src/language.ts',
        find: 'language.operations.map(describeOp)',
        replace: '[]',
      },
    ],
    tests,
  },
]
