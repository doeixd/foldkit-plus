const tests = ['packages/metakit/test/item67-kept.test.ts']

export default [
  {
    name: 'lose the row table when evaluating a bound term',
    edits: [
      {
        file: '../src/keptPositions.ts',
        find: 'bound?.implementations ?? foreign',
        replace: 'foreign',
      },
    ],
    tests,
  },
  {
    name: 'lose the table of an extracted keep',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'bindRow(predicate.node, predicate.binder, implementations)',
        replace: 'bindRow(predicate.node, predicate.binder, EMPTY_FOREIGN)',
      },
    ],
    tests,
  },
  {
    name: 'lose the table of an extracted fold predicate',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: 'bindRow(current.where.value, current.binder, implementations)',
        replace: 'bindRow(current.where.value, current.binder, EMPTY_FOREIGN)',
      },
    ],
    tests,
  },
  {
    name: 'replay every body with the predicate binding',
    edits: [
      {
        file: '../src/keptFolds.ts',
        find: 'const term = where?.node === body ? where : value',
        replace: 'const term = where',
      },
    ],
    tests,
  },
  {
    name: 'read the table of a copied binding before refusing it',
    edits: [
      {
        file: '../src/keptMakeFolds.ts',
        find: 'if (!isRow(term))',
        replace: "if ('implementations' in term) void term.implementations\n  if (!isRow(term))",
      },
    ],
    tests,
  },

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
