const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-effect-snapshot.test.ts'],
})

export default [
  edit('ask an unknown prototype for an Effect marker', "if (kind === 'other') {", 'if (false) {'),
  edit(
    'copy Error bookkeeping as declared fields',
    "if (parent === Error.prototype) throw new NotSpecified('Error bookkeeping')",
    '',
    './spec/values.ts',
  ),
  edit(
    'accept an inherited Effect prototype',
    'parent === optionBase || storedPrototypes.has(parent)',
    'parent === optionBase',
    './spec/values.ts',
  ),
  edit(
    'accept an exact copy of the Option prototype',
    'parent === optionBase || storedPrototypes.has(parent)',
    'storedPrototypes.has(parent)',
    './spec/values.ts',
  ),
  edit(
    'let a prototype trap escape the snapshot',
    'observe(() => Object.getPrototypeOf(current))',
    'Object.getPrototypeOf(current)',
    './spec/values.ts',
  ),
  edit(
    'invent a generic refusal for a named subclass',
    "if (typeof ctor?.value === 'function')",
    'if (false)',
    './spec/values.ts',
  ),
  edit(
    'visit a cyclic prototype twice',
    "if (seen.has(current)) throw new NotSpecified('cyclic prototype chain')",
    '',
    './spec/values.ts',
  ),
  edit(
    'let a failed Effect descriptor escape',
    'observe(() => Object.getOwnPropertyDescriptors(value))',
    'Object.getOwnPropertyDescriptors(value)',
  ),
  edit(
    'ask the caller for the Option tag',
    'const tag = optionTag(captured)',
    "const tag = optionTag(captured) && Reflect.get(value, '_tag')",
  ),
  edit(
    'invoke a Some payload getter while copying',
    "const payload = Object.getOwnPropertyDescriptor(captured, 'value')",
    "const payload = { value: Reflect.get(captured, 'value') }",
  ),
  edit(
    'report a malformed payload under a value key',
    'throw new CopyProblem(Option.none())\n      return Option.some(copyOf(payload.value))',
    "return invalidAt('value')\n      return Option.some(copyOf(payload.value))",
  ),
  edit('ignore extra own fields on Some', 'count !== 1 || !payload', '!payload'),
  edit('accept a payload on None', "if (tag === 'None' && count === 0)", "if (tag === 'None')"),
  edit(
    'require a Some payload to be enumerable',
    '!payload || !Object.hasOwn(payload',
    '!payload?.enumerable || !Object.hasOwn(payload',
  ),
  edit('reread the decimal scale', "ownData(captured, 'scale')", "ownData(value, 'scale')"),
  edit('recognize the instant on the proxy', 'isTime(captured)', 'isTime(value)'),
]
