/** `pnpm mutate packages/metakit/test/history-codec-version.mutations.ts`. */
const tests = ['packages/metakit/test/history-codec-version.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'an unchanged state Schema hides a changed arm pin',
    'historyIdentity',
    "arms: answered(arms, 'Changed').map(",
    "arms: answered(arms, 'Changed').filter(() => Option.getOrUndefined(state.running) !== pinned).map(",
  ),
  each(
    'a history of format 1 is refused',
    'historyTypes',
    "[FORMAT, 'metakit-history@2', 'metakit-history@1'] as const",
    "[FORMAT, 'metakit-history@2'] as const",
  ),
  each(
    'a journal of format 2 is refused',
    'journalCodec',
    "[JOURNAL_FORMAT, 'metakit-journal@3', 'metakit-journal@2'] as const",
    "[JOURNAL_FORMAT, 'metakit-journal@3'] as const",
  ),
  each(
    'a history is written under the format before',
    'historyTypes',
    "FORMAT = 'metakit-history@3' as const",
    "FORMAT = 'metakit-history@2' as const",
  ),
  each(
    'a history of format 1 is taken for one of format 2',
    'historyReplay',
    "_tag: 'Authored' as const,\n        format: h.format,",
    "_tag: 'Authored' as const,\n        format: 'metakit-history@3' as const,",
  ),
  each(
    'a text of format 1 is read with an envelope it has not',
    'historyTake',
    "typeof format === 'string' ? notSaidIn",
    "typeof format === 'number' ? notSaidIn",
  ),
  each(
    'a history of format 1 is written with an envelope it has not',
    'historyEncode',
    'if (Option.isSome(unsaid)) {',
    'if (void unsaid, false) {',
  ),
  each(
    'a journal of format 2 is read with an envelope it has not',
    'journalCodec',
    'if (Option.isSome(unsaid)) return yield*',
    'if (Option.isNone(unsaid) && false) return yield*',
  ),
  each(
    'an undefined in a raw command is taken for the envelope of a later format',
    'historyEscape',
    "if (sent && (within(command['input']) || within(command['supplied']))) return true",
    'if (within(command)) return true',
  ),
  each(
    'data that spells an envelope is taken for one',
    'historyEscape',
    'const data = isWireEscape(value) ? value.value : value',
    'const data = value',
  ),
  each(
    'what a step wrote is not asked',
    'historyEscape',
    "(within(answer['writes']) || within(answer['emitted']))",
    "within(answer['emitted'])",
  ),
  each(
    'what a step emitted is not asked',
    'historyEscape',
    "(within(answer['writes']) || within(answer['emitted']))",
    "within(answer['writes'])",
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
