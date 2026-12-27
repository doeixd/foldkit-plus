const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: [
    'packages/metakit/test/keyed-edit-text.test.ts',
    'packages/metakit/test/keyed-reads.test.ts',
  ],
})

export default [
  edit(
    'an append reads every existing row as a term',
    'ops/eval',
    'edit || readsRows(op, args)',
    'readsRows(op, args)',
  ),
  edit(
    'a duplicate insert projects its unchanged rows',
    'ops/eval',
    'evalRead(taken.arm, env, foreign, reads, opaque, edit)',
    'evalRead(taken.arm, env, foreign, reads, opaque)',
  ),
  edit(
    'the page normalizes every prior row on append',
    'compileNode',
    "lower(scope, args[0]!, edit ? 'edit' : undefined)",
    'lower(scope, args[0]!)',
  ),
  edit(
    'the page projects the no-op arm of an insert',
    'compileNode',
    "lower(scope, then, edit ? 'edit' : undefined, into)",
    'lower(scope, then, undefined, into)',
  ),
  edit(
    'a list appended elsewhere is also an in-place edit',
    'listEdit',
    "typeof target !== 'string' && readsTargetOf(target)(source)",
    'true',
  ),
]
