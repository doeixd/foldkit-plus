const tests = ['packages/metakit/test/value-key.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/ops/valueKey.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  change(
    'group key loses the distinction between text and numbers',
    "valueKey(raw, 'kept.group', 'group key')",
    "valueKey(String(raw), 'kept.group', 'group key')",
    '../src/keptGroup.ts',
  ),
  change(
    'join key loses the distinction between text and numbers',
    "valueKey(raw, at, 'join key')",
    "valueKey(String(raw), at, 'join key')",
    '../src/keptJoinState.ts',
  ),
  change(
    'composite join key drops its first field',
    'hasNull ? null : tupleText(parts)',
    'hasNull ? null : tupleText(parts.slice(1))',
    '../src/keptJoinState.ts',
  ),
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
