const tests = ['packages/metakit/test/t9-stacked-allowlists.test.ts']

export default [
  {
    name: 'a later allowlist replaces the earlier one',
    edits: [
      {
        file: '../src/interpreterBackend.ts',
        find: 'intersectAllowlists(allowlist, allowedNames(next.allowlist)),',
        replace: 'allowedNames(next.allowlist) ?? allowlist,',
      },
    ],
    tests,
  },
  {
    name: 'a later allowlist cannot narrow the earlier one',
    edits: [
      {
        file: '../src/interpreterBackend.ts',
        find: 'return new Set(Array.from(next).filter(key => current.has(key)))',
        replace: 'return current',
      },
    ],
    tests,
  },
]
