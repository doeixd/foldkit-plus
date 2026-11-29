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
        find: 'if (!Object.hasOwn(own, opName) || own[opName] !== op) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.restrict accepts a member under any key of its family',
    edits: [
      {
        file: '../src/language.ts',
        find: 'if (!Object.hasOwn(own, opName) || own[opName] !== op) {',
        replace: 'if (!Object.values(own).includes(op)) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.restrict checks the member against every family, not its own',
    edits: [
      {
        file: '../src/language.ts',
        find: 'const own = language.families[familyName] as Record<string, AnyOperation>',
        replace:
          'const own = Object.assign({}, ...Object.values(language.families)) as Record<string, AnyOperation>',
      },
    ],
    tests,
  },
]
