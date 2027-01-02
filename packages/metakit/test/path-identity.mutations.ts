export default [
  {
    name: 'a place read by its Schema composed with a root is read as the root reads',
    edits: [
      {
        file: '../src/path.ts',
        find: "(sameRead(from.forms, forms) || (Option.isSome(from.ast) && from.forms.terminal === 'declared'))",
        replace: 'sameRead(from.forms, forms)',
      },
    ],
    tests: ['packages/metakit/test/path-identity.test.ts'],
  },
]
