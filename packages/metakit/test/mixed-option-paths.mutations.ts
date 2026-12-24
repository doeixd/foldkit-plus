const edit = (name: string, find: string, replace: string, file = '../src/optionAmbiguity.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/mixed-option-paths.test.ts'],
})

export default [
  edit('assume ObjectKeyword excludes plain Options', 'SchemaAST.isObjectKeyword(member)', 'false'),
  edit('take a Void check for its decoded result', 'SchemaAST.isVoid(member)', 'false'),
  edit('assume a declaration rejects plain Options', 'SchemaAST.isDeclaration(member)', 'false'),
  edit('assume an opaque tag excludes Some and None', 'opaque(member) ||', 'false ||'),
  edit(
    'reject keyed rows beside an Option',
    'keyedDeclarations.get(run) !== undefined',
    'false',
    '../src/collectionOrigin.ts',
  ),
  edit(
    'reject a set beside an Option',
    'origin.collection.key === SET_ANNOTATION_KEY',
    'false',
    '../src/collectionOrigin.ts',
  ),
  edit('count a genuine Option as its own opaque neighbour', '|| containsOption(member)', ''),
]
