/** `pnpm mutate packages/durable/test/redacted.mutations.ts` */
const tests = ['packages/durable/test/redacted.test.ts']

export default [
  {
    name: 'a journal Schema is not checked',
    edits: [
      {
        file: '../src/codec.ts',
        find: "assertStorable('a journal Schema', schema)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a Redacted is not found below the top',
    edits: [
      {
        file: '../src/redacted.ts',
        find: 'for (const property of ast.propertySignatures) {',
        replace: 'for (const property of path === "" ? ast.propertySignatures : []) {',
      },
    ],
    tests,
  },
] as const
