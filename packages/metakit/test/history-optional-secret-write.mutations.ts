/** `pnpm mutate packages/metakit/test/history-optional-secret-write.mutations.ts`. */
const tests = ['packages/metakit/test/history-optional-secret-write.test.ts']

export default [
  {
    name: 'a written secret whose key may be left out is read back as a key left out',
    edits: [
      {
        file: '../src/historyHidden.ts',
        find: "read === 'stand-in' ? SchemaGetter.transform(() => SECRET_STAND_IN) : SchemaGetter.omit(),",
        replace: '(void read, SchemaGetter.omit()),',
      },
    ],
    tests,
  },
]
