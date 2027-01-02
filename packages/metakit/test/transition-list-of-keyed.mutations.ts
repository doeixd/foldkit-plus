export default [
  {
    name: 'elementNodes reads a held list as a record of fields',
    edits: [
      {
        file: '../src/transitionElement.ts',
        find: '    Array.isArray(element) ||\n    claimsTable(element) // a list this copy did not make is refused by name\n',
        replace: '    Array.isArray(element)\n',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
  {
    name: 'a whole element keeps a held list inside it',
    edits: [
      {
        file: '../src/transitionElement.ts',
        find: '{ whole: storedBeside(place, element, name) }',
        replace: '{ whole: toNode(element) }',
      },
      {
        file: '../src/transitionElement.ts',
        find: 'import { claimsTerm, isExpr, type ExprInput }',
        replace: 'import { claimsTerm, isExpr, toNode, type ExprInput }',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
  {
    name: 'a held list nested in a record is not unheld',
    edits: [
      {
        file: '../src/unheld.ts',
        find: 'const next = visit(field.value)',
        replace: 'const next = field.value',
      },
    ],
    tests: ['packages/metakit/test/transition-list-of-keyed.test.ts'],
  },
]
