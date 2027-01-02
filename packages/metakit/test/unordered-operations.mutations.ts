const edit = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/ops/${module}.ts`, find, replace }],
  tests: ['packages/metakit/test/unordered-operations.test.ts'],
})

export default [
  {
    name: 'specialize an unordered set into an ordered literal',
    edits: [{ file: '../src/unheld.ts', find: 'onPart && unorderedList(part)', replace: 'false' }],
    tests: ['packages/metakit/test/unordered-operations.test.ts'],
  },
  {
    name: 'lose the row read when a list holds a set',
    edits: [{ file: '../src/unheld.ts', find: "onPart?.('held')", replace: '' }],
    tests: ['packages/metakit/test/unordered-operations.test.ts'],
  },
  edit('read a position by insertion order', 'arrAt', "orderRefusal('arr.at', list) ?? ", ''),
  ...(
    [
      ['arrIndex', 'with', 'list'],
      ['arrOps', 'append', 'list'],
      ['arrOps', 'move', 'held'],
    ] as const
  ).map(([module, op, arg]) =>
    edit(
      `allow ${op} on an unordered list`,
      module,
      `orderRefusal('arr.${op}', ${arg})`,
      'undefined',
    ),
  ),
  edit('spread a set in an append of a held row', 'eval', ' || unorderedList(items)', ''),
  edit('skip the order check on folds', 'rows', 'orderRefusal(at(rows), unwrapped)', 'undefined'),
  edit(
    'refuse even a quantifier over a set',
    'rows',
    "id === 'find' || id === 'keep' || id === 'patch'",
    "id !== 'count'",
  ),
  edit(
    'check list order even when an index decides',
    'arrIndex',
    "badIndex('arr.with', index)",
    "orderRefusal('arr.with', list) ?? badIndex('arr.with', index)",
  ),
]
