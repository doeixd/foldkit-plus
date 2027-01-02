const tests = ['packages/metakit/test/list-replace.test.ts']
export default [
  {
    name: 'a held list loses its declaration on removal',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: "if (reader?.kind === 'held' || reader?.kind === 'selector') return reader.remove(list, key)",
        replace: '',
      },
    ],
    tests,
  },
  ...['pinned', 'remove', 'rekeyed'].map(at => ({
    name: at + ' accepts a partial list',
    edits: [
      {
        file: at !== 'rekeyed' ? '../src/loweredRows.ts' : '../src/loweredEdit.ts',
        find: "requireWhole(list, '" + at + "')",
        replace: '',
      },
    ],
    tests,
  })),
  {
    name: 'position writes always edit the first row',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: 'return editTable(reader, () => termWrite(list, at, value))',
        replace: 'return editTable(reader, () => termWrite(list, 0, value))',
      },
    ],
    tests,
  },
  {
    name: 'stored key writes skip replacement',
    edits: [
      {
        file: '../src/loweredEdit.ts',
        find: 'pageEdit(reader, () => termWrite(list, { key }, row))',
        replace: 'list',
      },
    ],
    tests,
  },
  {
    name: 'derived indexes keep the old key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: "readerOf(table)?.kind === 'entries' ? key : indexedRowKey(table, row, reject)",
        replace: 'key',
      },
    ],
    tests,
  },
  {
    name: 'explicit indexes derive a new key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: "readerOf(table)?.kind === 'entries' ? key : indexedRowKey(table, row, reject)",
        replace: 'indexedRowKey(table, row, reject)',
      },
    ],
    tests,
  },
  {
    name: 'page lets a row take another key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'if (!sameValueZero(next, key) && ordOf(table, next) !== undefined)\n      return reject(duplicate(table.keyField, next))',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'position writes accept known rows alone',
    edits: [{ file: '../src/ops/arrIndex.ts', find: 'if (isPart(list))', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'stored key writes accept known rows alone',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: "requireWhole(list, 'replace')",
        replace: '',
      },
    ],
    tests,
  },
]
