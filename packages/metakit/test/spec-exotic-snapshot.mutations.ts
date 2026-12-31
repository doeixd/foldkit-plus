const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-exotic-snapshot.test.ts'],
})

export default [
  edit(
    'let the date slot error escape',
    'observe(() => new Date(Date.prototype.getTime.call(value)))',
    'new Date(Date.prototype.getTime.call(value))',
  ),
  edit(
    'ask the proxy for the pattern source',
    "Reflect.get(RegExp.prototype, 'source', value)",
    "Reflect.get(value, 'source')",
  ),
  edit('ask the proxy for its set iterator', 'Set.prototype.values.call(value)', 'value.values()'),
  edit(
    'let a built-in ownKeys failure escape',
    'const keys = observe(() => Reflect.ownKeys(value))\n      if (proto === RegExp.prototype)',
    'const keys = Reflect.ownKeys(value)\n      if (proto === RegExp.prototype)',
  ),
]
