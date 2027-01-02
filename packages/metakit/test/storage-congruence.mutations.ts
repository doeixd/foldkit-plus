const tests = ['packages/metakit/test/storage-congruence.test.ts']

export default [
  {
    name: 'skip the stored post-state check after the signed-zero swap',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: "return checkOwners(owed, before, candidate, 'Written',",
        replace: "return checkOwners([], before, candidate, 'Written',",
      },
    ],
    tests,
  },
  {
    name: 'let a scalar path observe the stored sign of zero',
    edits: [
      {
        file: '../src/logicalWalk.ts',
        find: 'return same(value, -0) ? 0 : value',
        replace: 'return value',
      },
    ],
    tests,
  },
]
