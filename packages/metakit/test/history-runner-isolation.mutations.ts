const tests = ['packages/metakit/test/history-runner-isolation.test.ts']

export default [
  {
    name: 'the runner receives the state used to replay expected writes',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: 'prepared.step(runnerState, runnerCommand)',
        replace: 'prepared.step(currentState, runnerCommand)',
      },
    ],
    tests,
  },
  {
    name: 'the runner receives the command used to hash the history',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: 'prepared.step(runnerState, runnerCommand)',
        replace: 'prepared.step(runnerState, execCmd)',
      },
    ],
    tests,
  },
]
