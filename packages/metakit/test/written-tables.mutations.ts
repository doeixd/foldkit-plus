/** Row 231: mutations of each guard that keeps a keyed table a value the `Written` check may trust. */
const tests = [
  'packages/metakit/test/written-tables.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
]
const table = '../src/keyedTable.ts'
const index = '../src/keyedIndex.ts'
const read = '../src/loweredWrittenTable.ts'
const lowered = '../src/loweredWritten.ts'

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
    name: "read a row as unchanged where the table's index does not find it",
    edits: [
      { file: table, find: '      if (!holdsAt(table, key, row)) return false\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'leave a row the earlier table held under a new row’s key where it was',
    edits: [
      {
        file: table,
        find: '      if (keys.has(key) || (ord !== undefined && rowAtOrd(table, ord) === was)) return false\n',
        replace: '      if (keys.has(key)) return false\n',
      },
    ],
    tests,
  },
  {
    name: 'admit two new rows under one key',
    edits: [
      {
        file: table,
        find: '      if (keys.has(key) || (ord !== undefined && rowAtOrd(table, ord) === was)) return false\n',
        replace: '      if (ord !== undefined && rowAtOrd(table, ord) === was) return false\n',
      },
    ],
    tests,
  },
  {
    name: 'admit a key two rows hold in the lowered check',
    edits: [
      {
        file: read,
        find: '    if (key instanceof Refusal || seen.has(key)) return false\n',
        replace: '    if (key instanceof Refusal) return false\n',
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
    name: 'admit a Key.by list in a table no module made',
    edits: [
      {
        file: read,
        find: '  if (selected) return read.vouched !== undefined\n',
        replace: '  if (selected) return true\n',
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
        find: '  return selected || fresh.every(([stored, row]) => rowKey(row, field) === stored)\n',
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
        find: '    return sealed && keysHeld(field, selected, vouched) ? Sealed : Passes\n',
        replace: '    return sealed ? Sealed : Passes\n',
      },
    ],
    tests,
  },
]
