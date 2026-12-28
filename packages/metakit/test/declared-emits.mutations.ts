const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/declared-emits.test.ts'],
})

export default [
  each(
    'the live step drops a null field',
    'transitionStep',
    'put(record, named[0], valueOf(named[1]))',
    'const value = valueOf(named[1]); if (value !== null) put(record, named[0], value)',
  ),
  each(
    'the compiled step emits null for a present value',
    'compileLower',
    '[field, lower(at, node)] as const',
    '[field, J.value(null)] as const',
  ),
  each(
    'lifting changes the emitted field name',
    'transitionLift',
    '[name, move(node)] as const',
    "['before', move(node)] as const",
  ),
  each(
    'loading discards the emitted fields',
    'interpreterLoad',
    'fields: emit.fields.map(([name, index]) => [name, at(index)] as const)',
    'fields: []',
  ),
  each(
    'the executable identity loses field names',
    'transitionHash',
    'fields: e.fields.map(([field]) => [field, take()] as const)',
    "fields: e.fields.map(() => ['', take()] as const)",
  ),
]
