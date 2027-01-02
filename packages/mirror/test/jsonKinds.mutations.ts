/** `pnpm mutate packages/mirror/test/jsonKinds.mutations.ts`. */
export default [
  {
    name: 'a mirrored field is written as its Schema encodes it',
    edits: [
      {
        file: '../src/index.ts',
        find: "const form = jsonForm('A mirrored field', field)",
        replace: 'const form = field',
      },
    ],
    tests: ['packages/mirror/test/jsonKinds.test.ts'],
  },
]
