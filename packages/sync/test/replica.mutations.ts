/**
 * The replica's streams, broken in turn: `pnpm mutate
 * packages/sync/test/replica.mutations.ts` checks that a test fails for every one.
 */
export default [
  {
    name: 'a rejection is recorded after the state that took the edit back',
    edits: [
      {
        file: '../src/sync.ts',
        find: 'rejected: [...rejectionsOf(read.refusals), ...held.rejected].slice(0, 32),',
        replace: 'rejected: held.rejected,',
      },
      {
        file: '../src/sync.ts',
        find: '        const reached = (yield* stateNow).cursor',
        replace:
          '        yield* SynchronizedRef.update(heldRef, held => ({ ...held, rejected: [...rejectionsOf(refusals), ...held.rejected] }))\n        const reached = (yield* stateNow).cursor',
      },
    ],
    tests: ['packages/sync/test/sync.test.ts'],
  },
  {
    name: 'a cured error is cleared after the state that cured it',
    edits: [
      {
        file: '../src/sync.ts',
        find: '              lastError: undefined,\n',
        replace: '              lastError: held.lastError,\n',
      },
      {
        file: '../src/sync.ts',
        find: '        const reached = (yield* stateNow).cursor',
        replace:
          '        yield* SynchronizedRef.update(heldRef, held => ({ ...held, lastError: undefined }))\n        const reached = (yield* stateNow).cursor',
      },
    ],
    tests: ['packages/sync/test/sync.test.ts'],
  },
  {
    name: 'a stream subscribes to changes only after its first value is taken',
    edits: [
      {
        file: '../src/sync.ts',
        find: 'Stream.fromSubscription(signals)',
        replace: 'Stream.fromPubSub(statusSignals)',
      },
    ],
    tests: ['packages/sync/test/sync.test.ts'],
  },
  {
    name: 'a stamp is not told the replica',
    edits: [{ file: '../src/sync.ts', find: 'replicaId: operation.replicaId,', replace: '' }],
    tests: ['packages/sync/test/stamp.test.ts'],
  },
]
