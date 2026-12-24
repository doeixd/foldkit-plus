const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-fields.test.ts'],
})

export default [
  change(
    'the outer list must be an array',
    'loweredFields',
    'const rows = listRows(input)',
    'const rows = Array.isArray(input) ? input : undefined',
  ),
  change(
    'a field tuple must be an array',
    'loweredFields',
    'const field = listRows(original)',
    'const field = Array.isArray(original) ? original : undefined',
  ),
  change(
    'append accepts an omission bit',
    'loweredFields',
    "size !== 3 || op !== 'rec.make'",
    'size !== 3',
  ),
  change(
    'partial fields are complete',
    'loweredFields',
    'if (isPart(input)) return unsupported(op, PARTIAL_LIST)',
  ),
  change(
    'a field accessor runs',
    'loweredFields',
    'const name = dataOf(field, 0)',
    'const name = field[0]',
  ),
  change(
    'a field snapshot loses its hold',
    'ops/rec',
    'readFieldHold(original)',
    'readFieldHold(spec)',
  ),
]
