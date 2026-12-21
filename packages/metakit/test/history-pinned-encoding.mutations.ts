/** `pnpm mutate packages/metakit/test/history-pinned-encoding.mutations.ts`. */
const tests = ['packages/metakit/test/history-pinned-encoding.test.ts']

export default [
  {
    name: 'a rejected command is written without the arm it named',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: "command = { _tag: 'Rejected', arm: encodeOptionString(e.command.arm) } as Hashable",
        replace:
          "command = { _tag: 'Rejected', arm: encodeOptionString(Option.none()) } as Hashable",
      },
    ],
    tests,
  },
  {
    name: 'a recorded command is read without its outcome being decoded',
    edits: [
      {
        file: '../src/historyEntryDecode.ts',
        find: 'return { command, outcome }',
        replace: 'return { command, outcome: e.outcome }',
      },
    ],
    tests,
  },
]
