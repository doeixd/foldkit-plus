const tests = ['packages/metakit/test/direct-option-once.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})

export default [
  edit(
    'forget a missing own descriptor when looking up an inherited Option tag',
    'copyWalk.ts',
    'put(seen, key, answer)',
    'if (answer !== undefined) put(seen, key, answer)',
  ),
  edit('retry a failed Option payload descriptor', 'copyWalk.ts', 'put(seen, key, threw)', ''),
  edit(
    'retry a failed Option key enumeration',
    'copyWalk.ts',
    'put(seen, key, threw)',
    'if (key !== keysOf) put(seen, key, threw)',
  ),
  edit(
    'inspect a fresh set of keys while opening a plain Option',
    'plainOption.ts',
    'const keys = shape.ownKeys(value).length',
    'const keys = directShape.ownKeys(value).length',
  ),
  edit(
    'read a new payload while opening a declared Option',
    'loweredOption.ts',
    'const option = optionOf(value, shape)',
    'const option = optionOf(value)',
  ),
  edit(
    'read a new payload in the middle of a storage read',
    'loweredOption.ts',
    'const inner = effectOption(held, shape)',
    'const inner = effectOption(held)',
  ),
  edit(
    'check a leaf independently of the walk that read it',
    'readOnce.ts',
    'const shape = reads.reads?.shape ?? directShape',
    'const shape = directShape',
  ),
  edit(
    'skip accessor checks on nonplain leaves',
    'readOnce.ts',
    'if (isTable(value)) return undefined',
    'if (true) return undefined',
  ),
]
