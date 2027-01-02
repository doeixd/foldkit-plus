const tests = ['packages/metakit/test/solve-errors.test.ts']
const file = '../src/prove/solve.ts'
// A throw while solving, other than the lowering's refusal, becomes an undecided answer here.
const failedAnswer =
  "              return Effect.succeed(undecided(`z3 solver failed: ${reason}`, 'unsupported', reason))"

export default [
  {
    name: 'a throw while solving dies instead of becoming Unknown (H16)',
    edits: [
      {
        file,
        find: failedAnswer,
        replace: '              return Effect.die(cause)',
      },
    ],
    tests,
  },
  {
    name: 'a throw while solving is reported as SolverUnavailableError again',
    edits: [
      {
        file,
        find: failedAnswer,
        replace: '              return Effect.fail(new SolverUnavailableError({ cause }))',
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
