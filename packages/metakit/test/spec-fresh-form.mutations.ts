const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-fresh-form.test.ts'],
})

export default [
  edit(
    'place named fields in declaration order',
    'sort(fields, (a, b) => compare(a[0], b[0]))',
    'fields',
    '../src/storedOrder.ts',
  ),
  edit(
    'place every named field before matching an index',
    'precedes(keys[other]!, field[0])',
    'false',
    '../src/storedOrder.ts',
  ),
  edit(
    'place every index match before named fields',
    'precedes(keys[other]!, field[0])',
    'true',
    '../src/storedOrder.ts',
  ),
  edit(
    'place text fields in supplied order',
    "names.filter(name => typeof name === 'string').sort()",
    "names.filter(name => typeof name === 'string')",
  ),
  edit(
    'construct the record in placement order',
    'names.filter(name => stored.has(name)).map(name => [name, stored.get(name)])',
    'stored',
  ),
  edit(
    'settle conflicting symbol failures by insertion order',
    "throw new NotSpecified('priority of competing symbol placements')",
    'return Result.fail(failure.value)',
  ),
  edit(
    'wrap a fresh value when either form fits',
    "if (held === 'fresh' || Option.isNone(held)) return Result.succeed(bare.value)",
    "if (held === 'fresh' || Option.isNone(held)) return Result.succeed(some)",
  ),
  edit(
    'forget the previous form on a tie',
    'return Result.succeed(isOption(held.value) ? some : bare.value)',
    'return Result.succeed(bare.value)',
  ),
  edit(
    'strip the carried Some on placement',
    'Object.is(part, value.value) ? value : Option.some(part)',
    'part',
  ),
  edit(
    'attribute an unsupported Option union to a keyed list',
    "return refuse('a write to an ambiguous union holding an Option')",
    "return refuse('a write to an ambiguous union holding a keyed list')",
    '../src/passes/heldPrinted.ts',
  ),
]
