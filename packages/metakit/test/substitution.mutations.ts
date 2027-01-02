export default [
  {
    name: 'compare whole records by reference alone',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "Node.refusedForEquality('eq.is', args) ??\n    sameValue(args[0], args[1])",
        replace: "Node.refusedForEquality('eq.is', args) ??\n    (args[0] === args[1])",
      },
    ],
    tests: ['packages/metakit/test/substitution.test.ts'],
  },
  {
    name: 'pass a stored field through the projection',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'enter(held.value, childOf(this.#guide, key, this.#length), this.#shape)',
        replace: 'held.value',
      },
    ],
    tests: ['packages/metakit/test/substitution.test.ts'],
  },
]
