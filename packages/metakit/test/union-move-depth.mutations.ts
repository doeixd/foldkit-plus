export default [
  {
    name: 'a shallow list trusts members whose shared guide reached its depth limit',
    edits: [
      {
        file: '../src/directHeld.ts',
        find: "if (typeof at !== 'number' || guide[at]?.of !== ast.types[i] || !guide[at]?.child) return",
        replace: "if (typeof at !== 'number') return",
      },
      {
        file: '../src/directHeld.ts',
        find: 'if (!complete()) return false',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/union-move-depth.test.ts'],
  },
]
