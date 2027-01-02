const tests = ['packages/metakit/test/soundness-expr-h1-4.test.ts']

export default [
  {
    name: 'H1: partialRows skips readHeld on find without value',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: 'isTerms ? combined : readFoldResult(rows, combined)',
        replace: 'combined',
      },
    ],
    tests,
  },
  {
    name: 'H2: lookupPartial uses normalizeRead instead of readHeld for non-raw reads',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'enterRead(value, path, reads)',
        replace: 'normalizeRead(value)',
      },
    ],
    tests,
  },
  {
    name: 'H3: a row told no word of its related rows is baked in',
    edits: [
      {
        file: '../src/ops/waits.ts',
        find: "  Node.RowsOver.$is('Related')(rows.over) ||\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H3: a list’s rows are baked in where the body folds their related rows',
    edits: [
      {
        file: '../src/ops/waits.ts',
        find: "      (Node.$is('Rows')(at) && Node.RowsOver.$is('Related')(at.over)) ||\n",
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
