const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/conditional-append.test.ts'],
})

export default [
  edit(
    'only recognize an append in the else arm',
    'listEdit.ts',
    "if (node.then._tag === 'Call')",
    'if (false)',
  ),
  edit(
    'treat a conditional append copied elsewhere as an edit',
    'listEdit.ts',
    "typeof target !== 'string' && readsTargetOf(target)(source)",
    'true',
  ),
  edit(
    'specialize the first arm as a term even when it edits storage',
    'passes/frontDefinition.ts',
    'if (at === 0) return visit(part)',
    'if (at <= 1) return visit(part)',
  ),
]
