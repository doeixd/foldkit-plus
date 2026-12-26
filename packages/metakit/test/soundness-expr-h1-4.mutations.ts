const tests = ['packages/metakit/test/soundness-expr-h1-4.test.ts']

export default [
  {
    name: 'H1: partialRows skips readHeld on find without value',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '      return reader.value(readFoldResult(rows, combined))',
        replace: '      return reader.value(combined)',
      },
    ],
    tests,
  },
  {
    name: 'H2: lookupPartial uses normalizeRead instead of readHeld for non-raw reads',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'return raw ? found : Option.map(found, value => enterRead(value, path.forms, reads))',
        replace: 'return raw ? found : Option.map(found, normalizeRead)',
      },
    ],
    tests,
  },
  {
    name: 'H3: a row told no word of its related rows is baked in',
    edits: [
      {
        file: '../src/ops/waits.ts',
        find: "Node.RowsOver.$is('Related')(rows.over) || Node.rowsBody(rows)",
        replace: 'Node.rowsBody(rows)',
      },
    ],
    tests,
  },
  {
    name: 'H3: a list’s rows are baked in where the body folds their related rows',
    edits: [
      {
        file: '../src/ops/waits.ts',
        find: ' || Node.rowsBody(rows).some(containsRelated)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H4: residualizeNode skips -0 normalization on Lit',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: `      Lit: lit =>
        lit.value === undefined
          ? Node.Lit({ value: null })
          : Object.is(lit.value, -0)
            ? Node.Lit({ value: 0 })
            : lit,`,
        replace: '      Lit: lit => (lit.value === undefined ? Node.Lit({ value: null }) : lit),',
      },
    ],
    tests,
  },
  {
    name: 'H4: settleNode skips normalizeRead on Lit',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '      Lit: ({ value }) => (value === undefined ? null : normalizeRead(value)),',
        replace: '      Lit: ({ value }) => (value === undefined ? null : value),',
      },
    ],
    tests,
  },
]
