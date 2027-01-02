const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/set-digest.test.ts'],
})
export default [
  edit(
    'a digest follows the order a set is held in',
    'historyOrder',
    'made = recordedInOrder(mapped(typed, orderedWithin))',
    'made = mapped(typed, orderedWithin)',
  ),
  edit(
    'a set inside another is digested as it is held',
    'historyOrder',
    'recordedInOrder(mapped(typed, orderedWithin))',
    'recordedInOrder(typed)',
  ),
  edit(
    'a codec of a value that holds a set writes it as it is held',
    'historyOrder',
    '{ encoding: undefined }',
    '{}',
  ),
  edit(
    'every value is digested from its typed form',
    'historyOrder',
    'if (mayHoldUnordered(ast)) {',
    '{',
  ),
  edit(
    'a machine is hashed by the order its start holds a set in',
    'redactedJson',
    ': recordedInOrder(\n',
    ': ((each: SchemaAST.AST) => each)(\n',
  ),
  edit(
    'a secret in a set is written and ordered as it is',
    'redactedJson',
    'const made: SchemaAST.AST = isRedactedForm(ast)\n',
    'const made: SchemaAST.AST = false\n',
  ),
]
