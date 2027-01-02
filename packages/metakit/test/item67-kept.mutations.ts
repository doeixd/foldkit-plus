const tests = ['packages/metakit/test/item67-kept.test.ts']

export default [
  {
    name: 'terminal keep leaves the selected row in storage',
    edits: [
      {
        file: '../src/keptFromExpr.ts',
        find: "unwindSource(current, 'whole')",
        replace: "unwindSource(current, 'held')",
      },
    ],
    tests,
  },
  {
    name: 'count skips the logical read of its list',
    edits: [
      {
        file: '../src/keptFromExpr.ts',
        find: "unwindSource(current.args[0]!, 'whole')",
        replace: "unwindSource(current.args[0]!, 'held')",
      },
    ],
    tests,
  },
  {
    name: 'a list selection gives its stored rows to an observer',
    edits: [
      {
        file: '../src/keptSelection.ts',
        find: "spec.plan.answer === 'whole' ? openedFor(selected) : undefined",
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'a list selection renumbers its host keys',
    edits: [
      {
        file: '../src/keptSelection.ts',
        find: 'keys.push(entryAt(source, index)[1])',
        replace: 'keys.push(i)',
      },
    ],
    tests,
  },
  {
    name: 'a later selection still reads the original list',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: 'readList(s.spec, changedSource(s.source, deltas), s.receiver, s.outerEnv)',
        replace: 'readList(s.spec, s.source, s.receiver, s.outerEnv)',
      },
    ],
    tests,
  },

  {
    name: 'a copied selection changes its observation',
    edits: [
      {
        file: '../src/keptMakePipeline.ts',
        find: "if (!isAuthentic('kept-read', stage))",
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a list selection lets a receiver see fields it never declared',
    edits: [
      {
        file: '../src/keptReceive.ts',
        find: 'value => stageReceiver(into)(value)',
        replace: 'value => value',
      },
    ],
    tests,
  },
  {
    name: 'a nested keep forgets the list that chose its branch',
    edits: [
      {
        file: '../src/keptFromExpr.ts',
        find: 'Node.mapRows(part, replaceList, body => body)',
        replace:
          "Node.mapRows(part, () => Node.Path({segments:[],bound:binder,ast:path.ast,forms:endingAt(['exact'],path.ast)}), body => body)",
      },
    ],
    tests,
  },
  {
    name: 'a kept tuple selection is unhashable like an opaque callback',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'const stage = askRead(given)',
        replace: "throw Node.unmadePart('Kept', 'a selection'); const stage = askRead(given)",
      },
    ],
    tests: ['packages/metakit/test/tooling-context-format.test.ts'],
  },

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
        file: '../src/keptFromExpr.ts',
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
        file: '../src/keptFromExpr.ts',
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
        file: '../src/keptFromExpr.ts',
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
        file: '../src/keptFromExpr.ts',
        find: "unwindSource(current.over.list, 'held', Node.rowsBody(current))",
        replace: "unwindSource(current.over.list, 'held')",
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
