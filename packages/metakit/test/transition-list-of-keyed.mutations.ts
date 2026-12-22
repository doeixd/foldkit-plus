export default [
  {
    name: 'elementNodes reads a held list as a record of fields',
    edits: [
      {
        file: '../src/transitionLists.ts',
        find: '  Array.isArray(element) ||\n  claimsTable(element) // a list this copy did not make is refused by name\n',
        replace: '  Array.isArray(element)\n',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
  {
    name: 'a whole element keeps a held list inside it',
    edits: [
      {
        file: '../src/transitionLists.ts',
        find: '{ whole: toNode(unheld(element)) }',
        replace: '{ whole: toNode(element) }',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
  {
    name: 'a held list nested in a record is not unheld',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    if (inner !== descriptor.value) changes.push([key, inner])\n',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
]
