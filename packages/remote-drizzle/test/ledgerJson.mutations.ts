/** `pnpm mutate packages/remote-drizzle/test/ledgerJson.mutations.ts`. */
export default [
  {
    name: 'a request is the input as its Schema encodes it',
    edits: [
      {
        file: '../../remote-server/src/index.ts',
        find: 'const request = encodeRequest(given).pipe(',
        replace: 'const request = encodeInput(given).pipe(',
      },
    ],
    tests: ['packages/remote-drizzle/test/ledgerJson.test.ts'],
  },
]
