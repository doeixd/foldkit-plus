/** What `takers.test.ts` must notice: a function nobody listed, and options nobody asked about. */
const tests = ['packages/metakit-drizzle/test/takers.test.ts']
const [drizzle, writer] = ['../src/index.ts', '../../metakit/src/sqlWriter.ts']

export default [
  {
    name: 'a function that takes a transition is published and in no list',
    edits: [
      {
        file: drizzle,
        find: '\nexport interface DrizzleUpdate',
        replace:
          '\nexport const again: typeof toUpdate = (...args) => toUpdate(...args)\nexport interface DrizzleUpdate',
      },
    ],
    tests,
  },
  {
    name: 'the writer drops what it asked of an expression’s options',
    edits: [
      {
        file: writer,
        find: 'const asked = askClaims(given)\n    if (Result.isFailure(asked)) return Result.fail(asked.failure)',
        replace:
          'const asked = askClaims(undefined)\n    if (Result.isFailure(asked)) return Result.fail(asked.failure)',
      },
    ],
    tests,
  },
  {
    name: 'the writer drops what it asked of a step’s options',
    edits: [
      {
        file: writer,
        find: 'const asked = askClaims(given)\n      if',
        replace: 'const asked = askClaims(undefined)\n      if',
      },
    ],
    tests,
  },
  {
    name: 'the writer reads the policy again',
    edits: [
      {
        file: writer,
        find: 'const { rowPrefix, env, relations } = given ?? {}',
        replace: 'const { rowPrefix, env, relations, rewritePolicy: _ } = given ?? {}',
      },
    ],
    tests,
  },
]
