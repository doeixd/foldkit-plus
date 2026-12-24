const tests = ['packages/metakit/test/list-append.test.ts']
export default [
  {
    name: 'evaluation drops the appended row',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'return editTable(reader, () => reader.append(list, element))',
        replace: 'return list',
      },
    ],
    tests,
  },
  {
    name: 'page drops the appended row',
    edits: [
      {
        file: '../src/loweredOps.ts',
        find: 'return pageEdit(reader, () => reader.append(list, row))',
        replace: 'return list',
      },
    ],
    tests,
  },
  {
    name: 'page accepts incomplete lists',
    edits: [
      {
        file: '../src/loweredOps.ts',
        find: "if (isPart(list)) throw new Refusal('unsupported', 'arr.append', PARTIAL_LIST)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'evaluation accepts incomplete lists',
    edits: [{ file: '../src/ops/arrOps.ts', find: 'if (isPart(list))', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'a selector is treated as a field on append',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: "reader?.kind === 'selector' ? reader.keyOf(row) : tableRowKey(row, table)",
        replace: 'tableRowKey(row, table)',
      },
    ],
    tests,
  },
  {
    name: 'entries discard appended values',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: 'concat(table.toArray(), [row])',
        replace: 'table.toArray()',
      },
    ],
    tests,
  },
  {
    name: 'page leaves an interpreter refusal untranslated',
    edits: [
      {
        file: '../src/loweredRefusal.ts',
        find: 'throw new Refusal(error.reason, error.at, error.detail)',
        replace: 'throw error',
      },
    ],
    tests,
  },
]
