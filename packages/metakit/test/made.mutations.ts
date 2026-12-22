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
  {
    name: 'a thing made as one kind is authentic as another',
    edits: [
      {
        file: '../src/made.ts',
        find: 'madeAs(value) === kind',
        replace: 'madeAs(value) !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'what was not made is given the type unasked',
    edits: [
      {
        file: '../src/made.ts',
        find: 'if (!isAuthentic(kind, value)) throw new Error(refused)\n  return value',
        replace: 'return value as Authentic<T>',
      },
    ],
    tests,
  },
]
