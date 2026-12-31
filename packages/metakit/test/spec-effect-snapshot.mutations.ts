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
    'Option.isNone(captured)',
    "Reflect.get(value, '_tag') === 'None'",
  ),
  edit('reread the decimal scale', "ownData(captured, 'scale')", "ownData(value, 'scale')"),
  edit('recognize the instant on the proxy', 'isTime(captured)', 'isTime(value)'),
]
