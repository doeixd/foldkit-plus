export default [
  {
    name: 'the lowered reader hands back an unchecked terminal value',
    edits: [
      {
        file: '../../packages/metakit/src/loweredCopy.ts',
        find: 'end: whole,',
        replace: 'end: value => value,',
      },
    ],
    tests: ['scripts/test/publishedCopies.test.ts'],
  },
]
