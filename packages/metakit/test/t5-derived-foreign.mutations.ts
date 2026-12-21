const tests = ['packages/metakit/test/t5-derived-foreign.test.ts']

export default [
  {
    name: 'the dispatcher does not pass the evaluating table',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'result = apply(resolved.run, resolved.identity, [values, implementations])',
        replace: 'result = apply(resolved.run, resolved.identity, [values])',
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
        find: '    ...(spec.foreign === undefined ? {} : { requires: spec.foreign }),\n',
        replace: '',
      },
    ],
    tests,
  },
]
