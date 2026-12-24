const tests = ['packages/metakit/test/t5-derived-foreign.test.ts']

export default [
  {
    name: 'the dispatcher does not pass the evaluating table',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'entry.run(prepared, implementations)',
        replace: 'entry.run(prepared, EMPTY_FOREIGN)',
      },
    ],
    tests,
  },
  {
    name: 'a derived body prefers its definition-time table',
    edits: [
      {
        file: '../src/operationImplementations.ts',
        find: '      if (given.has(key)) continue\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a derived body ignores its definition-time table',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: '    ...(foreign === undefined ? {} : { requires: foreign }),\n',
        replace: '',
      },
    ],
    tests,
  },
]
