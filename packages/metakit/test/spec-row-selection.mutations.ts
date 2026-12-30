export default [
  {
    name: 'selection opens an ambiguous Option that the whole list refuses',
    edits: [
      {
        file: './spec/held.ts',
        find: "if (ambiguous(elements, row)) return Result.fail('no such value')",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/spec-row-selection.test.ts'],
  },
]
