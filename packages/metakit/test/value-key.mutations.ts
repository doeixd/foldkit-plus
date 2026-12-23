const tests = ['packages/metakit/test/value-key.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/ops/valueKey.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  change('the scalar output key drops its shape tag', "'s:' + asJson(value)", 'asJson(value)'),
  change(
    'counted keys lose scalar types',
    'return `s:${key}`',
    'return `n:${key}`',
    '../src/ops/rows.ts',
  ),
  change(
    'tuple keys join their parts without quoting',
    "parts.map(part => asJson(part)).join(',')",
    "parts.join('|')",
  ),
  change(
    'record keys retain insertion order',
    'Object.keys(value).sort(byCodePoint)',
    'Object.keys(value)',
  ),
  change('record keys lose field names', 'tupleText([name, part])', 'asJson(part)'),
  change(
    'keys keep lone surrogates',
    'text: wellFormed',
    'text: value => value',
    '../src/logicalDomain.ts',
  ),
]
