const tests = ['packages/metakit/test/solve-errors.test.ts']
const file = '../src/prove/solve.ts'

export default [
  {
    name: 'a throw while solving is reported as SolverUnavailableError again',
    edits: [
      {
        file,
        find: '              catch: cause => cause,\n            }).pipe(\n              Effect.orDie,',
        replace:
          '              catch: cause => new SolverUnavailableError({ cause }),\n            }).pipe(',
      },
    ],
    tests,
  },
  {
    name: 'lowering turns any Error into Unknown again',
    edits: [
      {
        file,
        find: 'if (!(error instanceof Unsupported)) throw error',
        replace: 'if (!(error instanceof Unsupported) && !(error instanceof Error)) throw error',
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
