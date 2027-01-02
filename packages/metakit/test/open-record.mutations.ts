const tests = ['packages/metakit/test/open-record.test.ts']
export default [
  {
    name: 'reconstruct a record from its explicit fields alone',
    edits: [
      { file: '../src/readRowField.ts', find: 'isRecord(held) ? { ...held } : {}', replace: '{}' },
    ],
    tests,
  },
]
