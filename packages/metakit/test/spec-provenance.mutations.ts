const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-provenance.test.ts'],
})

export default [
  edit(
    'drop storage on a text repair',
    'carried !== undefined && admits(ast, original)',
    'carried === original && admits(ast, original)',
  ),
  edit('reuse unrepaired text', 'value: carried, form:', 'value: original, form:'),
  edit(
    'discard sibling forms when repaired text fails its check',
    'admits(ast, original)',
    'admits(ast, carried)',
  ),
  edit(
    'treat repaired storage as constructor input',
    "{ value: carried, form: 'stored' }",
    "{ value: carried, form: 'given' }",
  ),
]
