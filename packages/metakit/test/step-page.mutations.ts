/** `pnpm mutate packages/metakit/test/step-page.mutations.ts`. */
export default [
  {
    name: 'the reader of stored values brings what reads a Schema itself',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: "import { askPlaceReaders, readsAgainAs } from './keptSchemas.js'",
        replace:
          "import { askPlaceReaders, readsAgainAs } from './keptSchemas.js'\nimport { withPlaceReaders } from './placeReaders.js'\nwithPlaceReaders()",
      },
    ],
    tests: ['packages/metakit/test/step-page.test.ts'],
  },
]
