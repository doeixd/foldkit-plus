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
        file: '../src/loweredBase.ts',
        find: 'return held !== undefined && holdsNul(held.value, seen)',
        replace: 'return false',
      },
    ],
    tests,
  },
  {
    name: 'the equality refusal must descend into an Effect Option',
    edits: [
      {
        file: '../src/loweredBase.ts',
        find: 'return held === undefined ? undefined : equalityRefusal(at, held.value, seen)',
        replace: 'return undefined',
      },
    ],
    tests,
  },
]
