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
        file: '../src/historyEncode.ts',
        find: '      startWire = encodeState(startVal) as Hashable',
        replace: '      startWire = startVal as Hashable',
      },
    ],
    tests,
  },
  {
    name: 'a written value is decoded as its wire form, unescaped by no Schema',
    edits: [
      {
        file: '../src/historyCodec.ts',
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
        file: '../src/historyEncode.ts',
        find: "detail: 'start does not match the state schema',",
        replace: "detail: (() => { throw new Error('died') })(),",
      },
    ],
    tests,
  },
  {
    name: 'a value its Schema refuses kills History.schema instead of being refused (#905)',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: 'encode: SchemaGetter.transformEffect((val: unknown) => {',
        replace:
          'encode: SchemaGetter.transform((val: unknown) => escapeWireValue(encodeBase(val), rawAst)),\n      extra: SchemaGetter.transformEffect((val: unknown) => {',
      },
    ],
    tests,
  },
]
