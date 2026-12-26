const logical = '../src/logicalWalk.ts'
const edit = (name: string, find: string, replace: string, file = logical) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/logical-once.test.ts'],
})
export default [
  edit(
    'start a fresh snapshot for each nested result',
    'at, options, ancestors, child, shape)',
    'at, options, ancestors, child, shapeOnce())',
  ),
  edit(
    'a schema-free path drops the operation shape',
    ', shape: reads?.reads?.shape',
    '',
    '../src/pathRead.ts',
  ),
  edit(
    'read the original array length through a get trap',
    "shape.descriptor(value, 'length')",
    '{value: value.length}',
    '../src/arrayLayout.ts',
  ),
  edit(
    'recheck array positions on the owner',
    'shape.descriptor(value, index) === undefined',
    '!hasOwn(value, index)',
  ),
  edit(
    'reopen a nested Option during conversion',
    'effectOption(value, shape)',
    'effectOption(value)',
  ),
  edit(
    'recheck the set mark independently',
    'isEffectHashSet(value, shape.descriptor)',
    'isEffectHashSet(value)',
  ),
  edit(
    'screen untrusted table claims on a second view',
    'claimsList(value, shape.descriptor)',
    'claimsList(value)',
  ),
  edit(
    'read a data property again after the walk',
    'shape.descriptor(value, key)',
    'Object.getOwnPropertyDescriptor(value, key)',
  ),
]
