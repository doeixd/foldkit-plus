/** `pnpm mutate packages/metakit/test/history-codec-version.mutations.ts`. */
const tests = ['packages/metakit/test/history-codec-version.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a history of format 1 is refused',
    'historyTypes',
    "[FORMAT, 'metakit-history@1'] as const",
    '[FORMAT] as const',
  ),
  each(
    'a journal of format 2 is refused',
    'journalCodec',
    "[JOURNAL_FORMAT, 'metakit-journal@2'] as const",
    '[JOURNAL_FORMAT] as const',
  ),
  each(
    'a history is written under the format before',
    'historyTypes',
    "FORMAT = 'metakit-history@2' as const",
    "FORMAT = 'metakit-history@1' as const",
  ),
  each(
    'a history of format 1 is taken for one of format 2',
    'historyReplay',
    "_tag: 'Authored' as const,\n        format: h.format,",
    "_tag: 'Authored' as const,\n        format: 'metakit-history@2' as const,",
  ),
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
