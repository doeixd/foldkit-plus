const tests = ['packages/metakit/test/arms-reuse.test.ts']

export default [
  {
    name: 'an arm that already carries its tag is copied again',
    edits: [
      {
        file: '../src/machine.ts',
        find: "'name' in transition && transition.name === name",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'arms are not frozen',
    edits: [{ file: '../src/machine.ts', find: 'Object.freeze(', replace: 'Object(' }],
    tests,
  },
]
