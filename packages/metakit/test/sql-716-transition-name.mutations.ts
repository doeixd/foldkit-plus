/**
 * A SQL refusal names the transition (#716): each mutation drops the name
 * from one place, or names a transition no machine registered.
 * `pnpm mutate packages/metakit/test/sql-716-transition-name.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-716-transition-name.test.ts'

export default [
  {
    name: 'Sql.toUpdate does not name the arm',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: '    return namingTransition(transition, lowered)\n',
        replace: '    return lowered\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'Drizzle.toUpdate does not name the arm',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: '  return namingTransition(transition, lowered)\n',
        replace: '  return lowered\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a transition with no name is named anyway',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "  if (!('name' in transition) || typeof transition.name !== 'string') return result\n  const name = transition.name\n",
        replace: "  const name = 'name' in transition ? String(transition.name) : 'undefined'\n",
      },
    ],
    tests: [test],
  },
  {
    name: 'an input refusal is placed under the transition as if it were a lowering refusal',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    error instanceof LowerUnsupportedError ? within(error, `the transition "${name}"`) : error,\n',
        replace:
          '    error instanceof LowerUnsupportedError\n      ? within(error, `the transition "${name}"`)\n      : unsupportedError(`the transition "${name}": ${error.message}`),\n',
      },
    ],
    tests: [test],
  },
]
