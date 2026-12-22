const tests = ['packages/metakit/test/semantics-claims.test.ts']

export default [
  {
    name: 'a literal takes a class instance',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: ': !isPlainObject(value)) return 1',
        replace: ': false) return 1',
      },
    ],
    tests,
  },
  {
    name: 'a literal checks an instance only at the top level',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '? outsideDomain(descriptor.value, inside)',
        replace: '? (isArray ? 0 : outsideDomain(descriptor.value, inside))',
      },
    ],
    tests,
  },
]
