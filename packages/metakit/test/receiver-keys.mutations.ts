const tests = ['packages/metakit/test/receiver-keys.test.ts']
export default [
  {
    name: 'all symbol indices are considered structural',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'SchemaAST.isSymbol(key) && !key.checks?.length && !key.encoding',
        replace: 'SchemaAST.isSymbol(key)',
      },
    ],
    tests,
  },
  {
    name: 'a nested declaration hides the callbacks of its members',
    edits: [
      {
        file: '../src/wholeCheckWalkable.ts',
        find: 'if (SchemaAST.isDeclaration(node)) {',
        replace:
          'if (SchemaAST.isDeclaration(node)) return Option.none()\n    if (SchemaAST.isDeclaration(node)) {',
      },
    ],
    tests,
  },
  {
    name: 'a suspended literal loses the optionality of its own key',
    edits: [
      {
        file: '../src/variantTags.ts',
        find: 'if (SchemaAST.isOptional(ast)) return Option.none()',
        replace: '',
      },
    ],
    tests,
  },
]
