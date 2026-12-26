/**
 * What a write answers of an input its Entity does not accept, broken in turn:
 * `pnpm mutate packages/entity/test/unwritable.mutations.ts`.
 */
const tests = ['packages/entity/test/unwritable.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/write.ts', find, replace }],
  tests,
})

export default [
  edit(
    'a link is judged by nothing',
    'encoded(entity, at, (target.fields.id as AnyField).schema, pointed.value)',
    'encoded(entity, at, Schema.Unknown, pointed.value)',
  ),
  edit(
    'a set is judged by nothing',
    'encoded(entity, { key, field: field.key }, field.schema, held)',
    'encoded(entity, { key, field: field.key }, Schema.Unknown, held)',
  ),
  edit(
    'an amount is judged by nothing',
    'encoded(entity, at, schema, by.value)',
    'encoded(entity, at, Schema.Unknown, by.value)',
  ),
  edit('the id is judged by nothing', '      write.id.field.schema,\n', '      Schema.Unknown,\n'),
  edit(
    'a computation reads its input as it is',
    '              write.input.schema.fields[key]!,\n',
    '              Schema.Unknown,\n',
  ),
  edit(
    'the revision is judged by nothing',
    'field.schema,\n          own(value as Readonly<Record<string, unknown>>, key),',
    'Schema.Unknown,\n          own(value as Readonly<Record<string, unknown>>, key),',
  ),
  edit('the refusal names no key', '      ...at,\n', "      ...at,\n      key: '',\n"),
  edit(
    'a key not asked for is judged',
    '      if (!asked(key)) continue\n      // A key the input',
    '      // A key the input',
  ),
]
