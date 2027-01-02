const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-array-shape.test.ts'],
})

export default [
  edit('take negative zero for a valid length', 'Object.is(length, -0) ||', 'false ||'),
  edit(
    'take an undisclosed descriptor for a hole',
    'return inconsistentAt(index)',
    'return invalidAt(index)',
  ),
  edit(
    'take a missing descriptor for an ordinary invalid element',
    "if (entry === undefined && typeof key === 'number') return inconsistentAt(key)",
    '',
  ),
  edit(
    'let the undisclosed descriptor trap escape',
    'observe(() => Object.getOwnPropertyDescriptor(value, index))',
    'Object.getOwnPropertyDescriptor(value, index)',
  ),
  edit(
    'reverse the stored positions',
    'result[index] = child(value, index)',
    'result[length - index - 1] = child(value, index)',
  ),
  edit('report a hole past the last index', 'return invalidAt(index)', 'return invalidAt(length)'),
  edit('accept a leading zero in an index', 'String(index) !== key', 'false'),
  edit(
    'ignore symbols on step arrays',
    "if (typeof key !== 'string') return invalidAt(key)",
    "if (typeof key !== 'string') continue",
  ),
]
