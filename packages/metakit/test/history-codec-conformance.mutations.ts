/**
 * Row 292 D (W12 item 73 (c)): the history codec, broken in one place where
 * it keeps what it was given:
 * `pnpm mutate packages/metakit/test/history-codec-conformance.mutations.ts`.
 */
const tests = ['packages/metakit/test/history-codec-conformance.test.ts']

export default [
  {
    name: "the start is written without its state Schema's encoding",
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: "jsonBy(codec, state, detail => ({ phase: 'schema', detail: `start: ${detail}` })),",
        replace: '(void codec, Effect.succeed(state as Hashable)),',
      },
    ],
    tests,
  },
  {
    name: 'a written value is decoded as its wire form, unescaped by no Schema',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: `    return Result.map(decodeWritePair(writeValueAst(stateAst, w), w.value, read), pair => ({
      ...w,
      value: pair.observed,
    }))`,
        replace: '    return Result.succeed(w)',
      },
    ],
    tests,
  },
  {
    name: 'a start its state Schema refuses kills History.encode instead of being refused (#905)',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: 'onFailure: why => new HistoryEncodeError(refused(why)),',
        replace: "onFailure: () => { throw new Error('died') },",
      },
    ],
    tests,
  },
  {
    name: 'a value its Schema refuses kills History.schema instead of being refused (#905)',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `encodeValue(machine, val as History<M> | Decoded<M>).pipe(
          Effect.mapError(err => new SchemaIssue.InvalidValue({ message: err.detail })),`,
        replace: `encodeValue(machine, val as History<M> | Decoded<M>).pipe(
          Effect.mapError(() => { throw new Error('died') }),`,
      },
    ],
    tests,
  },
]
