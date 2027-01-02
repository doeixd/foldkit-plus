const tests = ['packages/metakit/test/guide-memo.test.ts']
const check = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})
export default [
  check(
    'an earlier alias grants its guide to every place',
    'stateCopy.ts',
    'const checked = visit(snapshot)',
    'const checked = snapshot',
  ),
  check(
    'a receiver splits a shared but permitted alias',
    'stateCopy.ts',
    'const found = lookup(value)',
    'const found = undefined',
  ),
  check('later source identities are lost', 'stateCopy.ts', 'rest.set(value, entry)', ''),
  check('later snapshot identities are lost', 'stateCopy.ts', 'rest.set(snapshot, entry)', ''),
  check('additional guides can be inherited', 'stateCopy.ts', ', more: undefined }', ' }'),
  ...['one', 'two'].map(slot =>
    check(
      `snapshot in slot ${slot} is ignored`,
      'stateCopy.ts',
      ` || value === ${slot}?.snapshot`,
      '',
    ),
  ),
  check(
    'the receiver reads the caller again under an additional guide',
    'stateCopy.ts',
    'const checked = visit(snapshot)',
    'const checked = visit(value)',
  ),
  check(
    'a nested alias skips a second guide on a freshly copied child',
    'copyWalk.ts',
    'memo === undefined && (made.has(value) || state.fresh.has(value))',
    'made.has(value) || state.fresh.has(value)',
  ),
  check(
    'a reused record bypasses the inherited-field check',
    'copyWalk.ts',
    'const unowned = side.inherited(guide, out)',
    'const unowned = same ? undefined : side.inherited(guide, out)',
  ),
  check(
    'class fields lose prior descriptor reads',
    'stateCopyClass.ts',
    'const shape = state.reads?.shape ?? directShape',
    'const shape = directShape',
  ),
]
