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
        find: 'return Effect.succeed(Schema.encodeSync(codec)(state) as Hashable)',
        replace: 'return Effect.succeed(state as Hashable)',
      },
    ],
    tests,
  },
  {
    name: 'a written value is decoded as its wire form, unescaped by no Schema',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: `    return Result.map(decodeWriteTargetValue(writeValueAst(stateAst, w), w.value), value => ({
      ...w,
      value,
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
        find: "detail: refusedFor(error, 'start does not match the state schema'),",
        replace: "detail: (() => { throw new Error('died') })(),",
      },
    ],
    tests,
  },
  {
    name: 'a value its Schema refuses kills History.schema instead of being refused (#905)',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: 'encode: SchemaGetter.transformEffect((val: unknown) => {',
        replace:
          'encode: SchemaGetter.transform((val: unknown) => escapeWireValue(encodeBase(val), rawAst)),\n      extra: SchemaGetter.transformEffect((val: unknown) => {',
      },
    ],
    tests,
  },
]
