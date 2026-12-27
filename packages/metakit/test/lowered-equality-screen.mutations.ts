/**
 * Mutation spec for the lowered equality screen (#819).
 * `pnpm mutate packages/metakit/test/lowered-equality-screen.mutations.ts`.
 */
const tests = ['packages/metakit/test/lowered-equality-screen.test.ts']

export default [
  {
    name: 'the NUL walk must descend into an Effect Option',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: '        return nulRefusal(at, option.held, seen)',
        replace: '        return undefined',
      },
    ],
    tests,
  },
  {
    name: 'the equality refusal must refuse an Effect Option no Schema declares',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "      : new Refusal('unsupported', at, UNDECLARED_OPTION)",
        replace: '      : undefined',
      },
    ],
    tests,
  },
]
