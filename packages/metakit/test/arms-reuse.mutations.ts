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
        file: '../src/machineTypes.ts',
        find: '    : Object.freeze(\n        Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, { name }),',
        replace:
          '    : Object(\n        Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, { name }),',
      },
    ],
    tests,
  },
]
