const tests = ['packages/metakit/test/solve-errors.test.ts']
const file = '../src/prove/solve.ts'

export default [
  {
    name: 'a throw while solving dies instead of becoming Unknown (H16)',
    edits: [
      {
        file,
        find: '              Effect.catch(answer => Effect.succeed(answer)),',
        replace: '              Effect.orDie,',
      },
    ],
    tests,
  },
  {
    name: 'a throw while solving is reported as SolverUnavailableError again',
    edits: [
      {
        file,
        find: '              Effect.catch(answer => Effect.succeed(answer)),',
        replace:
          '              Effect.catch(cause => Effect.fail(new SolverUnavailableError({ cause }))),',
      },
    ],
    tests,
  },
  {
    name: 'the NUL re-check is given a fresh budget',
    edits: [
      {
        file,
        find: 'budgetMs - (now - startedAt)',
        replace: 'budgetMs',
      },
    ],
    tests,
  },
]
