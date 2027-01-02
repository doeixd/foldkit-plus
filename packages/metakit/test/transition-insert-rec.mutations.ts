export default [
  {
    name: 'Transition.insert does not read key fields from rec.make',
    edits: [
      {
        file: '../src/transitionLists.ts',
        find: 'const rec = recordFields(given.whole)',
        replace: 'const rec = Option.none()',
      },
    ],
    tests: ['packages/metakit/test/transition-insert-rec.test.ts'],
  },
  {
    name: 'fieldOfRecord returns the first field instead of matching by key name',
    edits: [
      {
        file: '../src/transitionLists.ts',
        find: '  const found = fields.find(([field]) => field === key)',
        replace: '  const found = fields[0]',
      },
    ],
    tests: ['packages/metakit/test/transition-insert-rec.test.ts'],
  },
  {
    name: 'fieldOfRecord does not throw when key field is missing from rec.make',
    edits: [
      {
        file: '../src/transitionLists.ts',
        find: '    throw new Error(`[metakit] Transition.${name}: the element has no key field "${key}"`)',
        replace: '    return fields[0]![1]',
      },
    ],
    tests: ['packages/metakit/test/transition-insert-rec.test.ts'],
  },
]
