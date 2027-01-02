/** Row 231: mutations of each guard that keeps a keyed table a value the `Written` check may trust. */
const tests = [
  'packages/metakit/test/written-tables.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
]
const table = '../src/keyedTable.ts'
const tree = '../src/keyedTree.ts'
const index = '../src/keyedIndex.ts'
const read = '../src/loweredWrittenTable.ts'
const lowered = '../src/loweredWrittenCheck.ts'
const rows = '../src/loweredRows.ts'

export default [
  {
    name: 'leave a leaf unfrozen',
    edits: [
      {
        file: tree,
        find: '      this.size = ords.length\n      freeze(this)\n',
        replace: '      this.size = ords.length\n',
      },
    ],
    tests,
  },
  {
    name: 'leave an inner node unfrozen',
    edits: [
      {
        file: tree,
        find: '      this.#kids = kids\n      freeze(this)\n',
        replace: '      this.#kids = kids\n',
      },
    ],
    tests,
  },
  {
    name: "hand a caller a leaf's own rows (row 232)",
    edits: [{ file: tree, find: 'return shown(this.#rows)', replace: 'return this.#rows' }],
    tests,
  },
  {
    name: "hand a caller an inner node's own children (row 232)",
    edits: [{ file: tree, find: 'return shown(this.#kids)', replace: 'return this.#kids' }],
    tests,
  },
  {
    name: 'leave a bucket of the index unfrozen',
    edits: [
      {
        file: index,
        find: '      this.#ords = ords\n      freeze(this)\n',
        replace: '      this.#ords = ords\n',
      },
    ],
    tests,
  },
  {
    name: 'leave a branch of the index unfrozen',
    edits: [
      {
        file: index,
        find: '      this.#kids = kids\n      freeze(this)\n',
        replace: '      this.#kids = kids\n',
      },
    ],
    tests,
  },
  {
    name: "hand a caller a bucket's own keys (row 232)",
    edits: [{ file: index, find: 'return shown(this.#keys)', replace: 'return this.#keys' }],
    tests,
  },
  {
    name: 'refuse a table not vouched for whose nodes the module made (row 232)',
    edits: [
      {
        file: read,
        find: '  const made = readMadeNode(node)\n  if (made !== undefined) {',
        replace: '  const made = readMadeNode(node)\n  if (made !== undefined && false) {',
      },
    ],
    tests,
  },
  {
    name: "leave a page's table unfrozen",
    edits: [
      { file: table, find: '    if (new.target === KeyedTable) freeze(this)\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'vouch for a table whose tree and index were not made together',
    edits: [
      {
        file: table,
        find: 'if (isFrozen(table) && madeTogether(table.tree, table.index)) vouch(table, reader)',
        replace:
          'if (isFrozen(table) && madeParts.get(table.tree) !== undefined) vouch(table, reader)',
      },
    ],
    tests,
  },
  {
    name: 'vouch for a table whose tree this module did not make',
    edits: [
      {
        file: table,
        find: 'if (isFrozen(table) && madeTogether(table.tree, table.index)) vouch(table, reader)',
        replace: 'if (isFrozen(table)) vouch(table, reader)',
      },
    ],
    tests,
  },
  {
    name: 'vouch for a write to a table built by hand (row 232)',
    edits: [
      {
        file: table,
        find: "  if (from === undefined || from.made) madeParts.set(tree, index === undefined ? 'none' : index)\n",
        replace: "  madeParts.set(tree, index === undefined ? 'none' : index)\n",
      },
    ],
    tests,
  },
  {
    name: 'vouch for a write to a tree and an index not made together (row 232)',
    edits: [
      {
        file: table,
        find: 'return { index, tree, made: madeTogether(tree, index) }',
        replace: 'return { index, tree, made: madeParts.get(tree) !== undefined }',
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
    edits: [{ file: table, find: '        wasOrds[w] === here &&\n', replace: '' }],
    tests,
  },
  {
    name: 'read a row stored under another key at its place before as unchanged',
    edits: [{ file: table, find: '        sameValueZero(keysOf(was)[w], key) &&\n', replace: '' }],
    tests,
  },
  {
    name: 'skip a branch of the index whose slots are alike',
    edits: [
      {
        file: index,
        find: '        if (kids[at] !== were[at]) changes(kids[at], were[at], out)\n',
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
        find: '        if (was !== ords[at]) add(out,',
        replace: '        if (false) add(out,',
      },
    ],
    tests,
  },
  {
    name: 'skip a key a bucket of the index dropped',
    edits: [
      {
        file: index,
        find: '        if (ordIn(now, keys[at]) === undefined)\n          add(out,',
        replace: '        if (false)\n          add(out,',
      },
    ],
    tests,
  },
  {
    name: 'skip a key the index moved where its shape changed',
    edits: [
      {
        file: index,
        find: '    if (was !== afterOrds[at]) add(out,',
        replace: '    if (false) add(out,',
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
        find: '    if (key === NO_KEY || keys.has(key)) return false\n',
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
        find: 'madeByKeyBy.get(structured) === undefined',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: "read a Key.by list by another selection's key (row 232)",
    edits: [
      {
        file: read,
        find: 'structured.id !== field ||',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "key a Key.by list's written row by its field (row 232)",
    edits: [
      {
        file: '../src/loweredKey.ts',
        find: '  if (by.structured !== undefined) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on an append (row 232)",
    edits: [
      {
        file: '../src/keyedList.ts',
        find: 'return this.#with(appended(this, key, row), row)',
        replace:
          'return keyedOfParts({ keyField: this.keyField, structured: undefined, whole: this.whole }, appended(this, key, row))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a replace (row 232)",
    edits: [
      {
        file: '../src/keyedList.ts',
        find: 'return this.#with(replacedAt(this, ord, key, next, row), row)',
        replace:
          'return keyedOfParts({ keyField: this.keyField, structured: undefined, whole: this.whole }, replacedAt(this, ord, key, next, row))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a remove (row 232)",
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'return ord === undefined ? table : tableOf(table, removedAt(table, ord, key))',
        replace:
          'return ord === undefined ? table : tableOf({ ...table, structured: undefined }, removedAt(table, ord, key))',
      },
    ],
    tests,
  },
  {
    name: "drop a Key.by list's declaration on a rebuild (row 232)",
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'return tableBy(keyField, rows, row => tableRowKey(row, source, reject), structured, reject)',
        replace:
          'return tableBy(keyField, rows, row => tableRowKey(row, source, reject), undefined, reject)',
      },
    ],
    tests,
  },
  {
    name: 'a repeated key silently drops a term edit instead of returning both rows',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: '() => fallback(reader),',
        replace: '() => table,',
      },
    ],
    tests,
  },
  {
    name: 'read an accessor of a table built by hand as data',
    edits: [
      {
        file: read,
        find: "  return descriptor !== undefined && hasOwn(descriptor, 'value')\n    ? { value: descriptor.value }\n    : undefined",
        replace:
          '  return descriptor !== undefined ? { value: Reflect.get(owner, key) } : undefined',
      },
    ],
    tests,
  },
  {
    name: 'walk a tree built by hand that holds itself',
    survives:
      'equivalent in its answer since row 240: the walk overflows the stack, which the copy catches as a value whose reading throws and refuses alike; it costs the walk, not the verdict',
    edits: [
      {
        file: read,
        find: '  if (!isObject(node) || !isPlainRecord(node) || open.has(node)) return false\n',
        replace: '  if (!isObject(node) || !isPlainRecord(node)) return false\n',
      },
    ],
    tests,
  },
  {
    name: 'trust a new row stored under a key it does not hold',
    edits: [
      {
        file: read,
        find: '  return every(fresh, entry => keyOf(entry[1]) === entry[0])\n',
        replace: '  return true\n',
      },
    ],
    tests,
  },
  {
    name: 'trust a table whose index does not find each row by its key',
    edits: [
      {
        file: lowered,
        find: '  if (whole && !keysHeld(keyOf, vouched)) keysUntrusted.add(value)\n',
        replace: '',
      },
    ],
    tests,
  },
  // Row 233, H1: a table holds each order key once, and a write is read place by place.
  {
    name: 'read a leaf whose order keys do not strictly increase',
    edits: [{ file: table, find: '      if (!(here > end)) return false\n', replace: '' }],
    tests,
  },
  {
    name: 'read each leaf apart from the leaves read before it',
    edits: [{ file: table, find: '      end = here\n', replace: '' }],
    tests,
  },
  {
    name: 'read a leaf holding more rows than order keys',
    edits: [
      {
        file: '../src/keyedTree.ts',
        find: '  return keysOf(node).length === size && rowsOf(node).length === size\n',
        replace: '  return true\n',
      },
    ],
    tests,
  },
  {
    name: 'trust a table whose order keys do not strictly increase',
    edits: [
      {
        file: table,
        find: '      if (!(ord > last)) return false\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'trust a table that stores a row under another key than the one read from it',
    edits: [
      {
        file: table,
        find: '      if (!sameValueZero(keys[at], key) || ordOf',
        replace: '      if (ordOf',
      },
    ],
    tests,
    survives:
      'no write leaves the index finding the key read from a row at its place while the tree stores it under another (`replacedAt` stores and indexes the key it is given); kept so `rowsNotIn`, which compares stored keys, compares the keys the index finds',
  },
  {
    name: 'trust a table whose index does not find a row at its place',
    edits: [
      {
        file: table,
        find: '      if (!sameValueZero(keys[at], key) || ordOf(table, key) !== ord) return false\n',
        replace: '      if (!sameValueZero(keys[at], key)) return false\n',
      },
    ],
    tests,
  },
  {
    name: 'build a node of a table through its constructor',
    edits: [
      {
        file: tree,
        find: '    if (token !== here)\n',
        replace: '    if (false)\n',
      },
    ],
    tests,
  },
]
