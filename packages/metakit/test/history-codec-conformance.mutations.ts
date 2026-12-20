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
        find: '    const startWire = encodeState(history.start) as Hashable',
        replace: '    const startWire = history.start as Hashable',
      },
    ],
    tests,
  },
  {
    name: 'a written value is decoded as its wire form, unescaped by no Schema',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: '    return Result.map(unescapeWireValue(w.value, valAst), value => ({ ...w, value }))',
        replace: '    return Result.succeed(w)',
      },
    ],
    tests,
  },
]
