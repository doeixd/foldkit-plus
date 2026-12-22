const tests = ['packages/metakit/test/made.test.ts']

export default [
  {
    name: 'every object is taken as made here',
    edits: [
      {
        file: '../src/made.ts',
        find: 'kinds.get(value) : undefined',
        replace: "'term' : undefined",
      },
    ],
    tests,
  },
  {
    name: 'the record is one a page can answer for',
    edits: [
      {
        file: '../src/made.ts',
        find: 'facts<object, MadeKind>()',
        replace: 'new WeakMap<object, MadeKind>()',
      },
    ],
    tests,
  },
]
