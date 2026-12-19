/**
 * The socket transport's reconnect backoff, broken in turn:
 * `pnpm mutate packages/sync/test/transportBackoff.mutations.ts`.
 */
const file = '../src/transport.ts'
const tests = ['packages/sync/test/transportBackoff.test.ts']

export default [
  {
    name: 'the wait has no cap',
    edits: [
      {
        file,
        find: 'Effect.succeed(Duration.min(duration, Duration.millis(maxRetryDelay))),',
        replace: 'Effect.succeed(duration),',
      },
    ],
    tests,
  },
  {
    name: 'the wait is not jittered',
    edits: [{ file, find: '        Schedule.jittered,\n', replace: '' }],
    tests,
  },
  {
    name: 'a healthy connection does not restart the backoff',
    edits: [{ file, find: '        backoff = undefined\n', replace: '' }],
    tests: ['packages/sync/test/transport.test.ts'],
  },
  {
    name: 'queued work fails one close too early',
    edits: [
      {
        file,
        find: "if (failures > maxRetries) failAll('transport closed')",
        replace: "if (failures >= maxRetries) failAll('transport closed')",
      },
    ],
    tests,
  },
  {
    name: 'queued work fails one close too late',
    edits: [
      {
        file,
        find: "if (failures > maxRetries) failAll('transport closed')",
        replace: "if (failures > maxRetries + 1) failAll('transport closed')",
      },
    ],
    tests,
  },
]
