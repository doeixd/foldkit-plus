/**
 * `pollLive` under the handlers' limits, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/pollLimits.mutations.ts`
 */
export default [
  {
    name: 'each subscribed row is read with its own fields, one read a row',
    edits: [
      {
        file: '../src/poll.ts',
        find: 'yield* rows(reads)',
        replace:
          'new Map((yield* Effect.forEach([...new Set(ours.map(({ id }) => id))], one => rows(id => id === one && reads(id)))).flatMap(found => [...found]))',
      },
    ],
    tests: ['packages/remote-drizzle/test/pollLimits.test.ts'],
  },
]
