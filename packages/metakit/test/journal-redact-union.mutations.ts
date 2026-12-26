/** `pnpm mutate packages/metakit/test/journal-redact-union.mutations.ts`. */
const tests = ['packages/metakit/test/journal-redact-union.test.ts']

export default [
  {
    name: 'a union’s value is read by its first member alone',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: '        .filter(({ ast }) => admits(ast, value))\n',
        replace: '        .slice(0, 1)\n',
      },
    ],
    tests,
  },
]
