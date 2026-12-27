/** `pnpm mutate packages/metakit/test/composed-ways.mutations.ts`. */
export default [
  {
    name: 'a value read as a narrower place declares it is opened on its way there',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: 'return movesAsHeld(mine, place) ? this.#narrowed() : Option.none()',
        replace: 'return Option.none()',
      },
    ],
    tests: ['packages/metakit/test/composed-ways.test.ts'],
  },
]
