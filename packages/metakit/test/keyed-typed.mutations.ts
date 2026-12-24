const keyedListFile = '../src/keyedList.ts'
const loweredRowsFile = '../src/loweredRows.ts'
const tests = ['packages/metakit/test/keyed-typed.test.ts']

const edit = (name: string, find: string, replace: string, file = keyedListFile) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the table keeps a mutable selector',
    'const selector = readSelectorShape(given)',
    'const selector = given',
    '../src/loweredObservedTable.ts',
  ),
  edit(
    'move lets a selector name two shapes',
    '  if (keys.length !== 1) return undefined\n',
    '',
    '../src/keyRow.ts',
  ),
  edit(
    'tuple keys agree by arity alone',
    'every(a.tuple, (name, at) => name === b.tuple[at])',
    'true',
    '../src/keyRow.ts',
  ),
  edit(
    'struct keys agree by label alone',
    'pair[0] === b.struct[at]![0] && pair[1] === b.struct[at]![1]',
    'pair[0] === b.struct[at]![0]',
    '../src/keyRow.ts',
  ),
  edit(
    'move treats the printed selector as a field name',
    'sameSelector(held.structured?.shape ?? held.keyField, selector)',
    "held.keyField === (typeof selector === 'string' ? selector : JSON.stringify(selector))",
    '../src/ops/arrOps.ts',
  ),
  edit(
    'the table stores rows from a second walk of the source',
    'const parts = partsOf(keys, held)',
    'const parts = partsOf(keys, rows)',
    '../src/keyedTable.ts',
  ),
  edit(
    'every table is a held list',
    "readerOf(value)?.kind === 'held'",
    'readerOf(value) !== undefined',
    '../src/loweredTable.ts',
  ),
  edit(
    'Keyed.fromTable: takes a table keyed by a selector as one keyed by a field',
    "if (readerOf(table)?.kind === 'selector') {",
    'if (false) {',
  ),
  edit(
    'Keyed.fromTable: tells a selector by its text',
    "if (readerOf(table)?.kind === 'selector') {",
    'if (table.keyField.startsWith(`{`)) {',
  ),
  edit(
    'a table keyed by a selector does not say so',
    "    kind: 'selector',\n",
    "  kind: 'table',\n",
    '../src/loweredObservedTable.ts',
  ),
  edit(
    'lookupOrd: skips keyFrom normalization before index lookup',
    'const held = keyFrom(key, list.structured)\n  return held === undefined || isRefusal(held) ? undefined : ordOf(list, held)',
    'return ordOf(list, key)',
  ),
  edit(
    'Keyed.get: returns none even when the key is held',
    'return ord === undefined ? Option.none() : Option.some(rowAt(list, ord) as Row)',
    'return ord === undefined ? Option.none() : Option.none()',
  ),
  edit(
    'Keyed.has: inverts presence check',
    '): boolean => lookupOrd(list, key) !== undefined',
    '): boolean => lookupOrd(list, key) === undefined',
  ),
  edit(
    'Keyed.indexOf: returns internal order key instead of rank',
    'return ord === undefined ? Option.none() : Option.some(rankOf(list, ord))',
    'return ord === undefined ? Option.none() : Option.some(ord)',
  ),
  edit(
    'Keyed.keys: reverses key order',
    '  return out\n}\n\n/** The rows of `list` in order. */',
    '  return out.reverse()\n}\n\n/** The rows of `list` in order. */',
  ),
  edit(
    'lowered rowOf: skips keyFrom normalization before index lookup',
    'const held = keyFrom(key)\n  if (isRefusal(held)) return null\n  const ord = ordOf(table, held)',
    'const ord = ordOf(table, key)',
    loweredRowsFile,
  ),
  edit(
    'lowered rowOf: returns null even when the key is held',
    'return ord === undefined ? null : (rowAt(table, ord) as Row)',
    'return ord === undefined ? null : null',
    loweredRowsFile,
  ),
]
