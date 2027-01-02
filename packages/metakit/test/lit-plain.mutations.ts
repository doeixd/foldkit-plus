const tests = ['packages/metakit/test/semantics-claims.test.ts']

export default [
  {
    name: 'a literal takes a class instance',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: '!(list ? isPlainArray(value) : isPlainRecord(value))',
        replace: '!(!list || isPlainArray(value))',
      },
    ],
    tests,
  },
  {
    name: 'a literal checks an instance only at the top level',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: 'copyOf(read!.value, walk, true)',
        replace: '(list ? read!.value : copyOf(read!.value, walk))',
      },
    ],
    tests,
  },
]
