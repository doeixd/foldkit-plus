const file = '../src/termPrototype.ts'
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/term-own.test.ts'],
})

export default [
  mutation('a caller supplies the record Schemas', 'key === RecordSchemasKey', 'false'),
  mutation('a caller edits the record list', 'freeze(records)', 'records'),
  ...(
    [
      ['a caller fills the empty list', 'freeze([])', '[]'],
      ['a caller edits a Schema pair', 'freeze([node, own] as const)', '[node, own]'],
    ] as const
  ).map(([name, find, replace]) => ({
    name,
    edits: [{ file: '../src/ops/core.ts', find, replace }],
    tests: ['packages/metakit/test/term-own.test.ts'],
  })),
  mutation('an extension can replace a protocol method', 'hasOwn(general, key)', 'false'),
  mutation('a caller supplies a class', '!isPlainObject(own)', 'false'),
  mutation('an extension admits getters', "!hasOwn(field, 'value')", 'false'),
  mutation('an extension admits hidden fields', '!field?.enumerable', 'field === undefined'),
  mutation('an extension installs a promise hook', "key === 'then'", 'false'),
  mutation('an extension installs a JSON hook', "key === 'toJSON'", 'false'),
  mutation('a caller claims a path', 'key === PathTypeId', 'false'),
  mutation(
    'a descriptor changes after inspection',
    'put(term, key, field.value)',
    'put(term, key, descriptorOf(own, key)!.value)',
  ),
  mutation(
    'the extension loses its __proto__ field to an inherited setter',
    'put(term, key, field.value)',
    'Reflect.set(term, key, field.value)',
  ),
  mutation('a caller claims a node', 'key === NodeKey', 'false'),
  mutation('a caller claims the type brand', 'key === ExprTypeId', 'false'),
]
