/**
 * The Drizzle query source's handling of what a request asks, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/compile.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/remote-drizzle/test/compile.test.ts']
const file = '../src/index.ts'
export default [
  {
    name: 'a search the SQL cannot hold fails the request as a defect',
    edits: [
      {
        file,
        find: '      if (error instanceof QueryCompileError)\n',
        replace: '      if (false)\n',
      },
    ],
    tests,
  },
  {
    name: 'Postgres folds text by its collation',
    edits: [
      {
        file: '../../metakit/src/sqlOperators.ts',
        find: "ctx.dialect === 'postgres' ? q`lower(${exactText(ctx.dialect, s)})` : q`lower(${s})`",
        replace: 'q`lower(${s})`',
      },
    ],
    tests: ['packages/remote-drizzle/test/conformance.test.ts'],
  },
  {
    // An input that cannot be run is refused before a query is read (`givenProblem`),
    // so what reaches these two is what a request's values come to: a sum past the range.
    // Either refuses it alone.
    name: 'what the request’s values come to is written though evaluation refuses it',
    edits: [
      {
        file: '../src/lowering.ts',
        find: "if (Node.$is('Lit')(each) && Node.isRefusal(each.value)) return each.value",
        replace: 'if (false) return each.value',
      },
      {
        file: '../src/render.ts',
        find: 'if (Result.isFailure(result)) {\n    throw new QueryCompileError(`${subject}',
        replace: 'if (false) {\n    throw new QueryCompileError(`${subject}',
      },
    ],
    tests: ['packages/remote-drizzle/test/stated.test.ts'],
  },
  {
    // A computation's own constant is no input, so only this refuses it.
    name: 'what metakit refuses of a literal is written anyway',
    edits: [
      {
        file: '../src/render.ts',
        find: 'if (Result.isFailure(result)) {\n    throw new QueryCompileError(`${subject}',
        replace: 'if (false) {\n    throw new QueryCompileError(`${subject}',
      },
    ],
    tests: ['packages/remote-drizzle/test/operators.test.ts'],
  },
]
