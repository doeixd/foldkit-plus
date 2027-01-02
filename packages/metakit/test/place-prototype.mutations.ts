export default [
  {
    name: 'inspect the prototype anew at each step of one read',
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: 'prototypeOf: owner => once<object | null>(owner, prototype, protoOf)',
        replace: 'prototypeOf: protoOf',
      },
    ],
    tests: ['packages/metakit/test/place-prototype.test.ts'],
  },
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
