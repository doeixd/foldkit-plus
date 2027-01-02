const tests = ['packages/metakit/test/arms-reuse.test.ts']

export default [
  {
    name: 'an arm that already carries its tag is copied again',
    edits: [
      {
        file: '../src/machineTypes.ts',
        find: "'name' in transition && transition.name === name",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'arms are not frozen',
    edits: [
      {
        file: '../src/made.ts',
        find: '  freeze(target)\n',
        replace: "  if (kind !== 'transition') freeze(target)\n",
      },
    ],
    tests,
  },
]
