/** `pnpm mutate packages/sync/test/redacted.mutations.ts` */
const tests = ['packages/sync/test/redacted.test.ts']

export default [
  {
    name: 'the Message is not checked',
    edits: [
      {
        file: '../src/sync.ts',
        find: 'assertStorable(`the Message of sync',
        replace: '(`the Message of sync',
      },
    ],
    tests,
  },
  {
    name: 'the shared state is not checked',
    edits: [
      {
        file: '../src/sync.ts',
        find: 'assertStorable(`the shared state of sync',
        replace: '(`the shared state of sync',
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
