const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-atoms.test.ts', 'packages/metakit/test/spec-markers.test.ts'],
})

export default [
  edit(
    'drop own properties of a date or set',
    'if (keys.length > 0) return invalidAt(keys[0]!)',
    'if (false) return invalidAt(keys[0]!)',
  ),
  edit(
    'read the instant tag before inspecting its descriptor',
    "DateTime.isDateTime, '_tag',",
    'DateTime.isDateTime,',
    './spec/values.ts',
  ),
  edit(
    'read an atom as an ordinary record',
    "typeof value === 'boolean' || isAtomic(value)",
    "typeof value === 'boolean'",
  ),
  edit('reuse the caller date', 'new Date(Date.prototype.getTime.call(value))', 'value'),
  edit('carry the pattern cursor', 'new RegExp(source, flags)', 'value'),
  edit(
    'normalize away the stored scale',
    'return Object.freeze(amount)',
    'return BigDecimal.normalize(amount)',
  ),
  edit('reuse the caller instant', 'DateTime.makeUnsafe(millis)', 'value'),
  edit('forget copies across roots', 'copies.set(value, copy)', 'copies.delete(value)'),
  edit(
    'trust the marker alone',
    'const proto = Object.getPrototypeOf(value)',
    'if (hasMarker(value)) return true; const proto = Object.getPrototypeOf(value)',
    './spec/values.ts',
  ),
  edit(
    'read an Option tag through an accessor',
    "data(value, '_tag')",
    "Reflect.get(value, '_tag')",
    './spec/values.ts',
  ),
  edit('read array accessors when copying', 'child(value, index)', 'copyOf(value[index])'),
  edit(
    'snapshot the state before checking input',
    'const copyOf = snapshot()',
    'const copyOf = snapshot(); copyOf(bound, given)',
    './spec/step.ts',
  ),
]
