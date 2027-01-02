const tests = ['packages/metakit/test/array-shape.test.ts']
const edit = (name: string, find: string, replace: string, file = '../src/arrayLayout.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  edit('admit a fractional length', '!isInteger(length) ||', ''),
  edit('admit a length past the array limit', 'length > 0xffff_ffff ||', ''),
  edit('trust ownKeys order in place of the first gap', 'if (count < length) {', 'if (false) {'),
  edit(
    'follow fabricated positions beyond the observed keys',
    'let end = count',
    'let end = length',
  ),
  edit(
    'treat hidden array elements as a partial input',
    'const missing = shape.descriptor(value, index) === undefined',
    'const missing = true',
    '../src/copyWalk.ts',
  ),
  edit('discard the first invalid own key', 'extra ??= key', 'extra = undefined'),
]
