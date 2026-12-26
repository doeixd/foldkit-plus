const tests = ['packages/metakit/test/made.test.ts']

export default [
  {
    name: 'every object is taken as made here',
    edits: [
      {
        file: '../src/made.ts',
        find: 'Stamp.kindOf)()',
        replace: "(value: unknown) => typeof value === 'object' ? 'term' as const : undefined)()",
      },
    ],
    tests,
  },
  {
    name: 'the record is a property a copy carries',
    edits: [
      {
        file: '../src/made.ts',
        find: 'readonly #kind: MadeKind',
        replace: 'readonly kind: MadeKind',
      },
      { file: '../src/made.ts', find: 'this.#kind = kind', replace: 'this.kind = kind' },
      {
        file: '../src/made.ts',
        find: '#kind in value\n      ? value.#kind',
        replace: "'kind' in value\n      ? (value as Stamp).kind",
      },
    ],
    tests,
  },
  {
    name: 'what is recorded can still change',
    edits: [{ file: '../src/made.ts', find: '  freeze(target)\n', replace: '' }],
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
