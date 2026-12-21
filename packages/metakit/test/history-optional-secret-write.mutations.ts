/** `pnpm mutate packages/metakit/test/history-optional-secret-write.mutations.ts`. */
const tests = ['packages/metakit/test/history-optional-secret-write.test.ts']

export default [
  {
    name: 'a marker that is the whole value of a written secret is decoded as a value',
    edits: [
      {
        file: '../src/historyValueCodec.ts',
        find: 'if (isRedactedMarker(raw) && isRedactedAst(typeAst)) {',
        replace: 'if (isRedactedMarker(raw) && isRedactedAst(typeAst) && raw === undefined) {',
      },
    ],
    tests,
  },
]
