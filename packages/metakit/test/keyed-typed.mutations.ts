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
    'lookupOrd: skips keyFrom normalization before index lookup',
    'const held = keyFrom(key)\n  return held instanceof Refusal ? undefined : ordOf(list, held)',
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
    '): ReadonlyArray<Row[K]> => list.toArray().map(row => row[list.keyField])',
    '): ReadonlyArray<Row[K]> => list.toArray().map(row => row[list.keyField]).reverse()',
  ),
  edit(
    'lowered rowOf: skips keyFrom normalization before index lookup',
    'const held = keyFrom(key)\n  if (held instanceof Refusal) return null\n  const ord = ordOf(table, held)',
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
