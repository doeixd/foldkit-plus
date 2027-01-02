const tests = ['packages/metakit/test/item67-kept.test.ts']

export default [
  {
    name: 'accept a self-dependent extracted fold',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'if (readsSource(path.segments, rowTerms))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'ask only the filters about their dependency on the list',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'unwindSource(current.over.list, Node.rowsBody(current))',
        replace: 'unwindSource(current.over.list)',
      },
    ],
    tests,
  },
  {
    name: 'ignore a source dependency through an ancestor or an element',
    edits: [
      {
        file: '../src/keptRows.ts',
        find: '!meets(path, list)',
        replace: 'path.length !== list.length || !meets(path, list)',
      },
    ],
    tests,
  },
  {
    name: 'refuse a fixed outer sibling of the source',
    edits: [{ file: '../src/keptRows.ts', find: '!meets(path, list)', replace: 'false' }],
    tests,
  },
]
