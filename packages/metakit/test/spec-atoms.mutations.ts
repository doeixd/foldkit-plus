const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-atoms.test.ts', 'packages/metakit/test/spec-markers.test.ts'],
})

export default [
  edit(
    'compare pattern flags by property',
    'regExpKey(a) === regExpKey(b)',
    'a.flags === b.flags',
    '../src/nodeText.ts',
  ),
  edit(
    'read conformance flags by property',
    'regExpKey(value)',
    'value.flags',
    '../src/conformanceValues.ts',
  ),
  edit(
    'read temporal flags by property',
    'regExpKey(v)',
    'v.flags',
    '../src/temporalExploreTypes.ts',
  ),
  edit(
    'ask a pattern for its flag overrides',
    'return [source, flags]',
    "return [source, Reflect.get(RegExp.prototype, 'flags', value)]",
    '../src/platform.ts',
  ),
  edit(
    'confuse Unicode sets with Unicode mode',
    "flag('v', 'unicodeSets')",
    "flag('v', 'unicode')",
    '../src/platform.ts',
  ),
  edit(
    'accept a pattern with its own extra fields',
    "const own = ownProperty(plain, value, key => key === 'lastIndex')",
    'const own = undefined',
    '../src/stateCopyBuiltins.ts',
  ),
  edit(
    'drop own properties of a built-in value',
    'if (key !== except) invalidAt(key)',
    'if (false) invalidAt(key)',
  ),
  edit('discard extra pattern fields', "rejectExtras('lastIndex')", ''),
  edit(
    'omit Unicode sets mode',
    'new RegExp(source, flags)',
    "new RegExp(source, flags.replace('v', ''))",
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
  edit('reuse the caller date', 'new Date(millis)', 'value'),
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
    'const proto: object | null = Object.getPrototypeOf(value)',
    'if (hasMarker(value)) return value; const proto: object | null = Object.getPrototypeOf(value)',
    './spec/values.ts',
  ),
  edit(
    'read an Option tag through an accessor',
    "data(value, '_tag')",
    "Reflect.get(value, '_tag')",
    './spec/values.ts',
  ),
  edit(
    'read a Some payload through an accessor in a logical read',
    "data(value, 'value')",
    "Reflect.get(value, 'value')",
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
