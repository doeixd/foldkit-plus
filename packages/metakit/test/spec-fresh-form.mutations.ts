const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-fresh-form.test.ts'],
})

export default [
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
