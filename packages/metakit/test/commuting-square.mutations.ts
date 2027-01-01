/**
 * Breakages of three of the four laws' adapters (kept, change plan, migration) and two of
 * the comparison loop itself, which the one square function must find
 * (row 238 part C's probe): `pnpm mutate packages/metakit/test/commuting-square.mutations.ts`
 */
const tests = ['packages/metakit/test/commuting-square.test.ts']

export default [
  {
    name: 'kept: a filter steps by the first row change of a commit only',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: '      for (const delta of deltas) cur = stepFilterOne(cur, delta, out)',
        replace:
          '      for (const delta of deltas.slice(0, 1)) cur = stepFilterOne(cur, delta, out)',
      },
    ],
    tests,
  },
  {
    name: "change plan: an Update by a term subtracts the term's amount",
    edits: [
      {
        file: '../src/change.ts',
        find: '          return (step.held + amount) as A',
        replace: '          return (step.held - amount) as A',
      },
    ],
    tests,
  },
  {
    name: "migration: an upcast passes the old input on instead of the upcast's",
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: '      const rawInput = evalTerm(nodeOf(up.input), up.toInputHoldPlan, env, foreign)',
        replace: '      const rawInput = inputCopy',
      },
    ],
    tests,
  },
  {
    name: 'square: the two ways round always agree',
    edits: [
      {
        file: './support/square.ts',
        find: '    if (!equal(left, right)) return Result.fail({ b, m, left, right })',
        replace: '    if (false) return Result.fail({ b, m, left, right })',
      },
    ],
    tests,
  },
  {
    name: 'square: every case is declined',
    edits: [
      {
        file: './support/square.ts',
        find: '    if (Result.isFailure(a) || Result.isFailure(n)) {',
        replace: '    if (true) {',
      },
    ],
    tests,
  },
]
