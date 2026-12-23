const tests = ['packages/metakit/test/opaque-result.test.ts']

export default [
  {
    name: 'opaque constructors accept an unrecorded result',
    edits: [
      {
        file: '../src/nodeTree.ts',
        find: "isOpaqueResult(part) ? part : wrong(at, 'an opaque result made here', part)",
        replace: 'part',
      },
    ],
    tests,
  },
  {
    name: 'the opaque constructor reads the body again to wrap it',
    edits: [
      {
        file: '../src/node.ts',
        find: "typeof run === 'function' ? handed(run) : run",
        replace: "typeof run === 'function' ? handed(parts.run) : run",
      },
    ],
    tests,
  },
]
