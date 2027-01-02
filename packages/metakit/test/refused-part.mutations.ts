export default [
  {
    name: 'a record keeps a refused part beside its readings',
    edits: [
      {
        file: '../src/termValue.ts',
        find: 'some(parts, isRefusal) || (leaves === undefined && !some(parts, isUnopened))',
        replace: 'leaves === undefined && !some(parts, isUnopened)',
      },
    ],
    tests: ['packages/metakit/test/refused-part.test.ts'],
  },
]
