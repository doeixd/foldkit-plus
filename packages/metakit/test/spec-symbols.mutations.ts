const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-symbols.test.ts'],
})

export default [
  edit(
    'lose symbol siblings on a write',
    'const others = fields(held)',
    'const others = Object.keys(held)',
    './spec/step.ts',
  ),
  edit(
    'skip declared forms under a symbol',
    'fields(held).map(name => [name, held[name]',
    'Object.keys(held).map(name => [name, held[name]',
  ),
  edit(
    'look up a declared symbol by its description',
    'fieldOf(container, key)',
    'fieldOf(container, name)',
  ),
  edit(
    'lose symbols when copying the input',
    'fields(value).map(key => [key, copyOf',
    'Object.keys(value).map(key => [key, copyOf',
  ),
  edit(
    'ignore a missing declared symbol',
    '...struct.propertySignatures.map(({ name }) => name)',
    '...Object.keys(value)',
  ),
  edit(
    'ignore symbol keys in member selection',
    'const keys = fields(value)',
    'const keys = Object.keys(value)',
  ),
  edit(
    'ignore symbol keys in member scoring',
    'fields(stored.success).filter',
    'Object.keys(stored.success).filter',
  ),
  edit(
    'retain the raw text under a symbol',
    'const part = normalize(value[key])',
    'const part = typeof key === "symbol" ? Result.succeed(value[key]) : normalize(value[key])',
  ),
  edit(
    'reuse a record whose symbol field changed',
    'Object.is(Reflect.get(from, key), Reflect.get(built, key))',
    '(typeof key === "symbol" || Object.is(Reflect.get(from, key), Reflect.get(built, key)))',
  ),
]
