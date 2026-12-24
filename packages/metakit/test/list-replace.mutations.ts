const tests = ['packages/metakit/test/list-replace.test.ts']
export default [
  {
    name: 'position writes always edit the first row',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: 'reader.write(list, at, nextValue)',
        replace: 'reader.write(list, 0, nextValue)',
      },
    ],
    tests,
  },
  {
    name: 'stored key writes skip replacement',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'return pageEdit(reader, () => reader.write(list, { key }, row))',
        replace: 'return list',
      },
    ],
    tests,
  },
  {
    name: 'derived indexes keep the old key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: "readerOf(table)?.kind === 'entries' ? key : indexedRowKey(table, row)",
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
        find: "readerOf(table)?.kind === 'entries' ? key : indexedRowKey(table, row)",
        replace: 'indexedRowKey(table, row)',
      },
    ],
    tests,
  },
  {
    name: 'page lets a row take another key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'if (next !== key && ordOf(table, next) !== undefined) throw duplicate(table.keyField, next)',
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
        find: "if (isPart(list)) throw new Refusal('unsupported', 'replace', PARTIAL_LIST)",
        replace: '',
      },
    ],
    tests,
  },
]
