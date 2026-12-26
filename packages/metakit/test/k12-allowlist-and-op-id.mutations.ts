const tests = ['packages/metakit/test/k12-allowlist-and-op-id.test.ts']

export default [
  {
    name: 'Operation.define accepts "@" in an operation id',
    edits: [
      {
        file: '../src/operationDefine.ts',
        find: "  if (id.includes('@')) {",
        replace: "  if (false && id.includes('@')) {",
      },
    ],
    tests,
  },
  {
    name: 'isForeignAllowed permits every operation even when allowlist is given',
    edits: [
      {
        file: '../src/foreignNames.ts',
        find: '): boolean => allowlist === undefined || reflectApply(setHas, allowlist, [name])',
        replace:
          '): boolean => allowlist === undefined || true || reflectApply(setHas, allowlist, [name])',
      },
    ],
    tests,
  },
]
