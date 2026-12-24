const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-fields.test.ts'],
})

export default [
  change(
    'a foreign list claim passes as an array',
    'loweredTable',
    'if (claimsList(value)) return LIST_NOT_MADE_HERE',
  ),
  change(
    'the outer list must be an array',
    'loweredTable',
    'const rows = wholeRows(input)',
    'const rows = Array.isArray(input) ? input : undefined',
  ),
  change(
    'a field tuple must be an array',
    'loweredTable',
    'const field = wholeRows(original)',
    'const field = Array.isArray(original) ? original : undefined',
  ),
  change(
    'append accepts an omission bit',
    'loweredTable',
    "size !== 3 || op !== 'rec.make'",
    'size !== 3',
  ),
  change('partial fields are complete', 'loweredTable', 'if (isPart(value)) return PARTIAL_LIST'),
  change(
    'a field accessor runs',
    'loweredTable',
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
