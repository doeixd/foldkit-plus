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
    'read a whole record in declaration order before placement',
    'new Set([...keys, ...struct.propertySignatures.map(({ name }) => name)])',
    'new Set([...struct.propertySignatures.map(({ name }) => name), ...keys])',
  ),
  edit(
    'report the first native symbol failure',
    "if (issue === undefined || typeof key !== 'symbol') return issue",
    'return issue',
    '../src/writeHolds.ts',
  ),
  edit(
    'let an earlier native symbol choose the detail at a shared site',
    'failure.detail !== issue.detail',
    'false',
    '../src/writeHolds.ts',
  ),
  edit(
    'settle conflicting symbol failures by insertion order',
    "return Result.fail('competing placements')",
    'return Result.fail(failure.value)',
  ),
  edit(
    'collapse matching symbol failures to a generic write',
    'if (Option.isSome(failure) && failure.value !== field.failure)',
    'if (Option.isSome(failure))',
  ),
  edit(
    'visit symbol fields before the text keys',
    'for (const name of [...text, ...symbols])',
    'for (const name of [...symbols, ...text])',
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
