const tests = ['packages/metakit/test/copy-walk.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  mutation(
    'a deep value it is inside is not looked for',
    'copyMarks.ts',
    'return far !== undefined && far.has(value)',
    'return false',
  ),
  mutation(
    'a value left is still counted as inside',
    'copyMarks.ts',
    'if (size < NEAR) near[size] = undefined',
    'if (size < 0) near[size] = undefined',
  ),
  mutation(
    'a near value it is inside is not looked for',
    'copyMarks.ts',
    'if (near[at] === value) return true',
    'if (near[at] === value) return false',
  ),
  mutation(
    'a tuple tail is cached without its length',
    'stateCopyForms.ts',
    'end <= tail ? prefix + end : ',
    '',
  ),
  mutation(
    'a short union member reuses a longer tuple’s last declaration',
    'stateCopyForms.ts',
    'if (end <= tail && length < prefix + tail) return read(at, length)',
    '',
  ),
  mutation('every list is read by its first position', 'stateCopyForms.ts', 'min(at, prefix)', '0'),
]
