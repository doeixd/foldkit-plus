const tests = ['packages/metakit/test/semantics-claims.test.ts']

export default [
  {
    name: 'a literal takes a class instance',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'if (prototype !== Object.prototype && prototype !== null) return true',
        replace: 'if (prototype !== Object.prototype && prototype !== null) return false',
      },
    ],
    tests,
  },
  {
    name: 'a literal checks an instance only at the top level',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "return !('value' in descriptor) || outsideDomain(descriptor.value, inside)",
        replace:
          "return !('value' in descriptor) || (isArray ? false : outsideDomain(descriptor.value, inside))",
      },
    ],
    tests,
  },
]
