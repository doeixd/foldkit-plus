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
  {
    name: 'Language.restrict keeps a member it was not given by identity',
    edits: [
      {
        file: '../src/language.ts',
        find: 'if (!own.includes(op)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.restrict checks the member against every family, not its own',
    edits: [
      {
        file: '../src/language.ts',
        find: 'const own = Object.values(language.families[familyName]!)',
        replace: 'const own = language.operations',
      },
    ],
    tests,
  },
]
