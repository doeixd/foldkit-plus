const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-exotic-snapshot.test.ts'],
})

export default [
  edit(
    'let the date slot error escape',
    'observe(() => Date.prototype.getTime.call(value))',
    'Date.prototype.getTime.call(value)',
  ),
  edit(
    'name an extra field before checking the date slot',
    'const millis = observe(() => Date.prototype.getTime.call(value))',
    'rejectExtras(); const millis = observe(() => Date.prototype.getTime.call(value))',
  ),
  edit(
    'name an extra field before checking the pattern slot',
    "const source = observe(() => Reflect.get(RegExp.prototype, 'source', value))",
    "rejectExtras('lastIndex'); const source = observe(() => Reflect.get(RegExp.prototype, 'source', value))",
  ),
  edit(
    'ask the proxy for the pattern source',
    "Reflect.get(RegExp.prototype, 'source', value)",
    "Reflect.get(value, 'source')",
  ),
  edit('ask the proxy for its set iterator', 'Set.prototype.values.call(value)', 'value.values()'),
  edit(
    'let a built-in ownKeys failure escape',
    'for (const key of observe(() => Reflect.ownKeys(value)))',
    'for (const key of Reflect.ownKeys(value))',
  ),
]
