/** `pnpm mutate packages/metakit/test/history-codec-version.mutations.ts`. */
const tests = ['packages/metakit/test/history-codec-version.test.ts']

export default [
  {
    name: 'the hash of a rule does not say which codec version its expression is of',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: 'codecVersion: CODEC_VERSION',
        replace: 'codecVersion: 3',
      },
    ],
    tests,
  },
  {
    name: 'a journal goes on over a state Schema it does not pin',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: '    if ((yield* schemaHash(schema)) !== segment.pins.stateSchema) {',
        replace: '    if ((yield* schemaHash(schema)) === undefined) {',
      },
    ],
    tests,
  },
]
