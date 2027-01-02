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
  change('partial fields are complete', 'loweredTable', 'if (isPart(value)) return PARTIAL_LIST'),
  change(
    'a field accessor runs',
    'loweredTable',
    'const entry = dataOf(rows, i)',
    'const entry = rows[i]',
  ),
]
