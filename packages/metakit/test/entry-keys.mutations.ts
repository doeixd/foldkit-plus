const tests = ['packages/metakit/test/entry-keys.test.ts']
export default [
  {
    name: 'field conversion shares an explicit index',
    edits: [
      {
        file: '../src/keyedList.ts',
        find: "if (readerOf(table)?.kind === 'entries')",
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'copy discards explicit keys',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: 'columnInto(table.tree, keys, keysOf)',
        replace: 'keys.push(10,20)',
      },
    ],
    tests,
  },
  {
    name: 'copy permits a mismatched length',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: 'if (rows.length !== table.size)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'filter derives keys for scalar entries',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: "if (reader.kind === 'entries') return result",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'updates skip the declared key',
    edits: [{ file: '../src/keptDelta.ts', find: 'checkRowKey(table, k, after)', replace: '' }],
    tests,
  },
  {
    name: 'additions and moves skip the declared key',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: "if (reader.kind === 'entries') return",
        replace: "if (reader.kind !== 'selector') return",
      },
    ],
    tests,
  },
  {
    name: 'selectors bypass key agreement',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: "if (reader.kind === 'entries') return",
        replace: "if (reader.kind !== 'table') return",
      },
    ],
    tests,
  },
]
