/**
 * The JSON form of a declaration's codecs, broken in turn:
 * `pnpm mutate packages/remote/test/jsonForm.mutations.ts`.
 */
const file = '../../surface/src/jsonForm.ts'
const form = ['packages/remote/test/jsonForm.test.ts']

const one = (name: string, find: string, replace: string, at = file, tests = form) => ({
  name,
  edits: [{ file: at, find, replace }],
  tests,
})

export default [
  one(
    'a declaration JSON cannot carry is made',
    'if (faults.length > 0) throw',
    'if (faults.length > 99) throw',
  ),
  one('a key left as undefined is sent as null', 'omitting(encoded)', 'encoded'),
  one(
    'undefined and null in one value are taken for each other',
    '!omits && members.some(isAbsent) && members.some(SchemaAST.isNull)',
    'false',
  ),
  one(
    'an instance whose Schema gives no JSON is taken',
    '      if (!hasForm(ast)) {\n',
    '      if (ast.typeParameters.length > 9) {\n',
  ),
  one(
    'a body compares its input as the wire holds it',
    'Schema.encodeSync(descriptor.StoredInput)(input)',
    'Schema.encodeSync(descriptor.Input)(input) as Readonly<Record<string, unknown>>',
    '../src/matching.ts',
    ['packages/remote/test/matching.test.ts'],
  ),
  one(
    'a stored write is sent as it is held',
    'JSON.stringify(encodeWrite(write))',
    'JSON.stringify(write)',
    '../src/outbox.ts',
    ['packages/remote/test/outboxJson.test.ts'],
  ),
]
