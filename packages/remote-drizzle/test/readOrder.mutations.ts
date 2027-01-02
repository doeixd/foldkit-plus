/**
 * A Drizzle read answered in the order its rows are held:
 * `pnpm mutate packages/remote-drizzle/test/readOrder.mutations.ts`.
 */
export default [
  {
    name: 'the rows stay as the database gives them',
    edits: [
      {
        file: '../src/index.ts',
        find: 'return RemoteServer.inOrder(context.ids, records)',
        replace: 'return records',
      },
    ],
    tests: ['packages/remote-drizzle/test/readOrder.test.ts'],
  },
]
