const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-exotic-snapshot.test.ts'],
})

export default [
  edit(
    'use the live map iterator',
    'Array.from(Map.prototype.entries.call(value))',
    'Map.prototype.entries.call(value)',
  ),
  edit(
    'retain a supplied map key',
    'out.set(copyOf(key), copyOf(item))',
    'out.set(key, copyOf(item))',
  ),
  edit(
    'retain a supplied map value',
    'out.set(copyOf(key), copyOf(item))',
    'out.set(copyOf(key), item)',
  ),
  edit('name the entry by its value', 'path.push({ mapKey: key })', 'path.push({ mapKey: item })'),
  edit(
    'omit a set member position',
    'path.push(index)\n        const copied = copyOf(item)',
    'const copied = copyOf(item)',
  ),
  edit(
    'bypass map property checks',
    '      rejectExtras()\n      // Capture membership',
    '      if (proto !== Map.prototype) rejectExtras()\n      // Capture membership',
  ),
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
