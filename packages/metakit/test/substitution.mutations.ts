const omitRead = (name: string, file: string, raw: string) => ({
  name,
  edits: [
    { file: '../src/ops/' + file, find: 'return readHeld(' + raw + ')', replace: 'return ' + raw },
  ],
  tests: ['packages/metakit/test/substitution.test.ts'],
})

export default [
  {
    name: 'compare whole records by reference alone',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "Node.refusedForEquality('eq.is', args) ??\n    sameValue(args[0], args[1])",
        replace: "Node.refusedForEquality('eq.is', args) ??\n    (args[0] === args[1])",
      },
    ],
    tests: ['packages/metakit/test/substitution.test.ts'],
  },
  omitRead('pass a stored field through the projection', 'recGet.ts', 'raw'),
  {
    name: 'pass a stored element through the projection',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'withRows(checked, enterRow(list.forms, reads))',
        replace: 'withRows(checked, row => row)',
      },
    ],
    tests: ['packages/metakit/test/substitution.test.ts'],
  },
]
