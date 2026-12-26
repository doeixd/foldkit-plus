/** `#857`: `pnpm mutate packages/metakit/test/vacuous-facts.mutations.ts` */
const tests = ['packages/metakit/test/vacuous-facts.test.ts']

export default [
  {
    name: 'a True under facts is not asked whether they admit anything',
    edits: [
      {
        file: '../src/prove/refute.ts',
        find: '          : admitsNothing(slices, given, options, spentMs, perRow),',
        replace: '          : Effect.succeed(false),',
      },
    ],
    tests,
  },
  {
    name: 'every True under facts is vacuous',
    edits: [
      {
        file: '../src/prove/refute.ts',
        find: "    return SolverAnswer.$is('Unsat')(answer)\n",
        replace: '    return answer !== undefined\n',
      },
    ],
    tests,
  },
  {
    name: 'a True under facts does not list them',
    edits: [
      {
        file: '../src/prove/refute.ts',
        find: '              ...Verdict.Proved(evidence.tier, evidence.solver, assumptions),',
        replace: '              ...Verdict.Proved(evidence.tier, evidence.solver),',
      },
    ],
    tests,
  },
  {
    name: "the step's checker is not given the facts",
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '    transition,\n    assume,\n',
        replace: '    transition,\n    [],\n',
      },
    ],
    tests,
  },
  {
    name: "the invariant's checker is not given the facts",
    edits: [
      {
        file: '../src/prove.ts',
        find: 'invariantUnder(schema, goal, assumedNodes)',
        replace: 'invariantUnder(schema, goal, [])',
      },
    ],
    tests,
  },
  {
    name: "the invariant's checker proves under contradicting facts unmarked",
    edits: [
      {
        file: '../src/abstract/invariant.ts',
        find: "  if (!state.propagate()) return provedVacuously('zone')\n",
        replace: '',
      },
    ],
    tests,
  },
]
