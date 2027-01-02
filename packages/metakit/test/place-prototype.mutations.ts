export default [
  {
    name: 'let a prototype exception escape while opening a declared place',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: "return unsupported('a value whose reading throws')",
        replace: "throw new Error('unreadable')",
      },
    ],
    tests: ['packages/metakit/test/place-prototype.test.ts'],
  },
]
