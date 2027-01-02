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
  {
    name: 'an expression another codec version wrote is not refused for its version',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: 'if (version === CODEC_VERSION) {',
        replace: 'if (version === CODEC_VERSION || version === CODEC_VERSION - 1) {',
      },
    ],
    tests,
  },
  {
    name: 'the wire refuses an expression of another codec version before its decoder says why',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: 'const ExprWire = Schema.Unknown',
        replace:
          'const ExprWire = Schema.Struct({ codecVersion: Schema.Literal(4), nodes: Schema.Unknown })',
      },
    ],
    tests,
  },
  {
    name: 'a decode error says only its name to who prints it',
    edits: [
      {
        file: '../src/artifactSchema.ts',
        find: ': `[metakit/artifact] decode (${this.phase}) at ${this.path}: ${this.detail}`',
        replace: ": ''",
      },
    ],
    tests,
  },
]
