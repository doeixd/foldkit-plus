const tests = ['packages/metakit/test/compiled-option-once.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})

export default [
  edit(
    'walk every row before opening a fold source at a storage position',
    'compileNode.ts',
    "J.invoke(J.member(scope.reads, rows ? 'list' : 'end'), [expr])",
    "J.invoke(J.member(scope.reads, 'end'), [expr])",
  ),
  edit(
    'reopen a compiled Option outside the descriptor cache',
    'loweredCopy.ts',
    'return openRead(value, form, state.reads?.shape)',
    'return openRead(value, form)',
  ),
  edit(
    'omit nonplain leaf checks in compiled reads',
    'loweredCopy.ts',
    'const stop = leafStop(copy, state)',
    'const stop = leafStop(null, state)',
  ),
  edit(
    'open only the outer Effect Option in storage',
    'loweredOption.ts',
    'held = heldIn(inner)',
    'return heldIn(inner)',
  ),
  edit(
    'treat a plain record in storage as an encoded Option',
    'loweredOption.ts',
    'const inner = effectOption(held, shape)',
    'const inner = optionOf(held, shape)',
  ),
]
