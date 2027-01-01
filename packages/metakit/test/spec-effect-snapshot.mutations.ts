const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-effect-snapshot.test.ts'],
})

export default [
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
