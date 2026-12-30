export default [
  {
    name: 'only retain the last omitted field of a record',
    edits: [
      {
        file: './spec/held.ts',
        find: 'fields.filter(isList).flat()',
        replace: 'fields.slice(-1).filter(isList).flat()',
      },
    ],
    tests: ['packages/metakit/test/spec-omission.test.ts'],
  },
  {
    name: 'lose the field list of an appended record',
    edits: [
      {
        file: './spec/evaluate.ts',
        find: 'constructed(answered.success.at(-1), args[1])',
        replace: 'return answered',
      },
    ],
    tests: ['packages/metakit/test/spec-omission.test.ts'],
  },
]
