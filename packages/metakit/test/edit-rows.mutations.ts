const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/edit-rows.test.ts'],
})

export default [
  edit(
    'specialize a patch as a fresh list',
    'transitionPatch.ts',
    " || node.fold.id === 'patch'",
    '',
  ),
  edit('read moved rows as fresh values', 'listEdit.ts', " && id !== 'arr.move'", ''),
  edit(
    'read the whole list before a positional replacement',
    'listEdit.ts',
    " && id !== 'arr.with'",
    '',
  ),
  edit(
    'compile a structured move from a normalized list',
    'compileNode.ts',
    "useStructured(unit, 'move'), [\n        listSource(),",
    "useStructured(unit, 'move'), [\n        lower(scope, list),",
  ),
  edit(
    'compile a positional replacement from a normalized list',
    'compileNode.ts',
    "useStructured(unit, 'setAt'), [\n        listSource(),",
    "useStructured(unit, 'setAt'), [\n        lower(scope, list),",
  ),
  edit(
    'treat the supplied row as already stored',
    'ops/eval.ts',
    'opaque, edit && i === 0',
    'opaque, edit',
  ),
]
