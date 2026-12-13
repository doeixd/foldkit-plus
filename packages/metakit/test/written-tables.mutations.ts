/** Row 231: mutations of each guard that keeps a keyed table a value the `Written` check may trust. */
const tests = [
  'packages/metakit/test/written-tables.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
]
const table = '../src/keyedTable.ts'
const index = '../src/keyedIndex.ts'
const read = '../src/loweredWrittenTable.ts'
const lowered = '../src/loweredWritten.ts'
const rows = '../src/loweredRows.ts'

export default [
  {
    name: "leave a leaf's rows unfrozen",
    edits: [{ file: table, find: '    rows: Object.freeze(rows),\n', replace: '    rows,\n' }],
    tests,
  },
  {
    name: "leave an inner node's children unfrozen",
    edits: [
      {
        file: table,
        find: 'mins: Object.freeze(mins), kids: Object.freeze(kids), size })',
        replace: 'mins: Object.freeze(mins), kids, size })',
      },
    ],
    tests,
  },
  {
    name: 'leave a bucket of the index unfrozen',
    edits: [
      {
        file: index,
        find: '  Object.freeze({ hash, keys: Object.freeze(keys), ords: Object.freeze(ords) })',
        replace: '  ({ hash, keys: Object.freeze(keys), ords: Object.freeze(ords) })',
      },
    ],
    tests,
  },
  {
    name: 'leave a branch of the index unfrozen',
    edits: [
      {
        file: index,
        find: '  Object.freeze({ bitmap, kids: Object.freeze(kids) })',
        replace: '  ({ bitmap, kids: Object.freeze(kids) })',
      },
    ],
    tests,
  },
  {
    name: "leave a page's table unfrozen",
    edits: [{ file: table, find: '      Object.freeze(this)\n', replace: '' }],
    tests,
  },
  {
    name: 'vouch for a table whose tree and index were not made together',
    edits: [
      {
        file: table,
        find: '    madeParts.get(table.tree) === table.index\n',
        replace: '    true\n',
      },
    ],
    tests,
  },
  {
    name: 'vouch for a table whose tree this module did not make',
    edits: [
      {
        file: table,
        find: '    madeParts.has(table.tree) &&\n    madeParts.get(table.tree) === table.index\n',
        replace: '    true\n',
      },
    ],
    tests,
  },
  {
    name: 'vouch for a write to a table built by hand (row 232)',
    edits: [
      {
        file: table,
        find: '  if (from === undefined || from.made) madeParts.set(tree, index)\n',
        replace: '  madeParts.set(tree, index)\n',
      },
    ],
    tests,
  },
  {
    name: 'vouch for a write to a tree and an index not made together (row 232)',
    edits: [
      {
        file: table,
        find: 'made: madeParts.has(tree) && madeParts.get(tree) === index',
        replace: 'made: madeParts.has(tree)',
      },
    ],
    tests,
  },
  {
    name: "read a row as unchanged where the table's index does not find it at its place",
    edits: [
      { file: table, find: '      if (ordOf(table, key) !== here) return false\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'read a row object held at another place before as unchanged',
    edits: [{ file: table, find: 'was.ords[w] === here && was.keys', replace: 'was.keys' }],
    tests,
  },
  {
    name: 'read a row stored under another key at its place before as unchanged',
    edits: [{ file: table, find: ' && was.keys[w] === key && ', replace: ' && ' }],
    tests,
  },
  {
    name: 'skip a branch of the index whose slots are alike',
    edits: [
      {
        file: index,
        find: '        if (now.kids[at] !== then.kids[at]) changes(now.kids[at], then.kids[at], out)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'skip a branch of the index whose slots differ',
    edits: [
      {
        file: index,
        find: '      const bit = bits & -bits\n      changes(',
        replace: '      const bit = bits & -bits\n      if (false) changes(',
      },
    ],
    tests,
  },
  {
    name: 'skip a key a bucket of the index moved',
    edits: [
      {
        file: index,
        find: '        if (was !== now.ords[at]) out.push(',
        replace: '        if (false) out.push(',
      },
    ],
    tests,
  },
  {
    name: 'skip a key a bucket of the index dropped',
    edits: [
      {
        file: index,
        find: '        if (ordIn(now, then.keys[at]) === undefined)\n',
        replace: '        if (false)\n',
      },
    ],
    tests,
  },
  {
    name: 'skip a key the index moved where its shape changed',
    edits: [
      {
        file: index,
        find: '  for (const [key, ord] of after) if (before.get(key) !== ord) out.push(',
        replace: '  for (const [key, ord] of after) if (false) out.push(',
      },
    ],
    tests,
  },
  {
    name: 'leave a row the earlier table held under a new row’s key where it was',
    edits: [
      {
        file: table,
        find: '    if (then !== undefined && then !== now && keyAtOrd(table, then, key)) return undefined\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'admit a key two rows hold in the lowered check',
    edits: [
      {
        file: read,
        find: '    if (key === NO_KEY || seen.has(key)) return false\n',
        replace: '    if (key === NO_KEY) return false\n',
      },
    ],
    tests,
  },
  {
    name: "skip the lowered check of the rows' keys",
    edits: [
      {
        file: lowered,
        find: '        !keysDistinct(check.keyed, check.selected === true, table)\n',
        replace: '        false\n',
      },
    ],
    tests,
  },
  {
    name: 'admit a Key.by list whose keys the check cannot read',
    edits: [
      {
        file: read,
        find: '  if (keyOf === undefined) return false\n',
        replace: '  if (keyOf === undefined) return true\n',
      },
    ],
    tests,
  },
  {
    name: "read a Key.by list's keys by its field (row 232)",
    edits: [
      {
        file: read,
        find: '  if (!selected) {\n',
        replace: '  if (true) {\n',
      },
    ],
    tests,
  },
  {
    name: 'read a Key.by list by a key Key.by did not make (row 232)',
    edits: [
      {
        file: read,
        find: ' || !madeByKeyBy.has(structured)) {\n',
        replace: ') {\n',
      },
    ],
    tests,
  },
  {
    name: "read a Key.by list by another selection's key (row 232)",
    edits: [
      {
        file: read,
        find: '  if (structured === undefined || structured.id !== field || ',
        replace: '  if (structured === undefined || ',
      },
    ],
    tests,
  },
  {
    name: "key a Key.by list's written row by its field (row 232)",
    edits: [
      {
        file: rows,
        find: '  if (list.structured !== undefined) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on an append (row 232)",
    edits: [
      {
        file: rows,
        find: '...appended(list, key, row), list.structured)',
        replace: '...appended(list, key, row))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a replace (row 232)",
    edits: [
      {
        file: rows,
        find: '...replacedAt(list, ord, key, next, row), list.structured)',
        replace: '...replacedAt(list, ord, key, next, row))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a remove (row 232)",
    edits: [
      {
        file: rows,
        find: '...removedAt(list, ord, key), list.structured)',
        replace: '...removedAt(list, ord, key))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a rebuild (row 232)",
    edits: [
      {
        file: rows,
        find: '...partsOf(keys, rows), by.structured)',
        replace: '...partsOf(keys, rows))',
      },
    ],
    tests,
  },
  {
    name: 'read an accessor of a table built by hand as data',
    edits: [
      {
        file: read,
        find: "  return descriptor !== undefined && 'value' in descriptor ? { value: descriptor.value } : undefined",
        replace:
          '  return descriptor !== undefined ? { value: Reflect.get(owner, key) } : undefined',
      },
    ],
    tests,
  },
  {
    name: 'walk a tree built by hand that holds itself',
    edits: [
      {
        file: read,
        find: '  if (!isObject(node) || !isPlain(node) || open.has(node)) return false\n',
        replace: '  if (!isObject(node) || !isPlain(node)) return false\n',
      },
    ],
    tests,
  },
  {
    name: 'trust a new row stored under a key it does not hold',
    edits: [
      {
        file: read,
        find: '  return fresh.every(([stored, row]) => keyOf(row) === stored)\n',
        replace: '  return true\n',
      },
    ],
    tests,
  },
  {
    name: 'seal a table whose index does not find each row by its key',
    edits: [
      {
        file: lowered,
        find: '    return sealed && keysHeld(keyOf, vouched) ? Sealed : Passes\n',
        replace: '    return sealed ? Sealed : Passes\n',
      },
    ],
    tests,
  },
]
