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
        file: '../src/nodeText.ts',
        find: 'if (value === undefined) return null\n  if (Object.is(value, -0)) return 0',
        replace: 'if (value === undefined) return null\n  if (Object.is(value, -0)) return value',
      },
    ],
    tests,
  },
]
