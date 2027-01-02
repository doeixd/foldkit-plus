const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/declared-emits.test.ts'],
})

export default [
  each(
    'SQL updates ignore declared emit admission',
    'sqlStatements',
    'if (destinationOf(entry) !== undefined) {',
    'if (false) {',
  ),
  each(
    'a portable bundle drops the destination Schema',
    'bundle',
    '...carried, ...destinations, ...predicateRefusals',
    '...carried, ...predicateRefusals',
  ),
  each(
    'the executable hash ignores the emit destination',
    'transitionHash',
    'destinationOf(entry)?.schema',
    'undefined',
  ),
  each(
    'the live step drops a null field',
    'transitionStep',
    'put(record, named[0], valueOf(named[1]))',
    'const value = valueOf(named[1]); if (value !== null) put(record, named[0], value)',
  ),
  each(
    'the compiled step emits null for a present value',
    'compileEmit',
    '[field, lower(at, node)] as const',
    '[field, J.value(null)] as const',
  ),
  each(
    'lifting leaves emitted reads on the child',
    'transitionLift',
    'mapEmit(entry, move)',
    'entry',
  ),
  each(
    'rewriting changes the emitted field name',
    'transitionEmit',
    '[field[0], visit(field[1])] as const',
    "['before', visit(field[1])] as const",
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
