const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-list-marks.test.ts'],
})

export default [
  edit(
    'a list mark is checked by property access on a proxy',
    'descriptorAt(value, TableId) !== undefined',
    'Reflect.get(value, TableId) !== undefined',
    '../src/loweredTable.ts',
  ),
  edit(
    'a copied list is refused as a partial list',
    'if (claimsList(value, shape.descriptor)) return unsupported(at, LIST_NOT_MADE_HERE)',
    'if (claimsList(value, shape.descriptor)) return unsupported(at, PARTIAL_LIST)',
    '../src/logicalWalk.ts',
  ),
  edit(
    'let a table descriptor trap escape a path read',
    'observe(() => Object.getOwnPropertyDescriptor(value, KEYED_TABLE))',
    'Object.getOwnPropertyDescriptor(value, KEYED_TABLE)',
  ),
  edit(
    'public evaluation trusts table copies with the original prototype',
    'if (claimsList(value, shape.descriptor)) return unsupported(at, LIST_NOT_MADE_HERE)',
    'if (claimsList(value, shape.descriptor)) return Object.isFrozen(value) ? value : unsupported(at, LIST_NOT_MADE_HERE)',
    '../src/logicalWalk.ts',
  ),
  edit(
    'accept both copies of a list mark',
    'Array.isArray(value) || proto === null || proto === Object.prototype',
    'false',
  ),
  edit(
    'let an inherited mark vouch for a carrier',
    'if (!table && !list) return undefined',
    'if (!table && !list) return HELD_LIST in value ? Result.succeed(value) : undefined',
  ),
  edit(
    'read a list mark from a getter',
    'table?.value !== true',
    'Reflect.get(value, KEYED_TABLE) !== true',
  ),
  edit('count known rows as the whole list', 'whole?.value !== true', 'whole?.value === undefined'),
  edit(
    'read completeness from a getter',
    'whole?.value !== true',
    "Reflect.get(value, 'whole') !== true",
  ),
  edit(
    'give a page table the completeness requirement of a held list',
    'if (list) {\n      if (list.value',
    "if (!list) return Result.fail('no such value')\n    if (list) {\n      if (list.value",
  ),
  edit(
    'refuse even a genuine whole list',
    'Array.isArray(value) || proto === null || proto === Object.prototype',
    'true',
  ),
  edit(
    'count positions on a forged marked array',
    'markedList(value) ?? Result.succeed(value)',
    'Result.succeed(value)',
  ),
]
