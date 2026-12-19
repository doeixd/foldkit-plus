const tests = ['packages/metakit/test/t6-language-derived.test.ts']

export default [
  {
    name: 'Language.complete accepts missing bindings',
    edits: [
      {
        file: '../src/language.ts',
        find: 'if (missing.length > 0 || misbound.length > 0)',
        replace: 'if (false && (missing.length > 0 || misbound.length > 0))',
      },
    ],
    tests: [...tests, 'packages/metakit/test/language.test.ts'],
  },
  {
    name: 'Operation.implement accepts a derived operation',
    edits: [
      {
        file: '../src/operationImplementations.ts',
        find: "if ('implementation' in op)",
        replace: "if (false && 'implementation' in op)",
      },
    ],
    tests,
  },
]
