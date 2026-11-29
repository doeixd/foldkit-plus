export default [
  {
    name: 'the codec writes a bound read as its level, not its distance',
    edits: [
      {
        file: '../src/artifactEncode.ts',
        find: '                bound: scope.length - 1 - index,',
        replace: '                bound: index,',
      },
    ],
    tests: ['packages/metakit/test/artifact-canonical.test.ts'],
  },
  {
    name: 'decode resolves a distance from the outermost fold',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '                  const fold = bound[bound.length - 1 - distance]',
        replace: '                  const fold = bound[distance]',
      },
    ],
    tests: ['packages/metakit/test/artifact-canonical.test.ts'],
  },
]
