const tests = ['packages/metakit/test/k23-partial-record.test.ts']

export default [
  {
    name: 'a partial Record counts as whole',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '  struct.indexSignatures.length === 0 &&\n',
        replace: '',
      },
    ],
    tests,
  },
]
