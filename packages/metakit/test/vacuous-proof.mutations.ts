/** `#784`: `pnpm mutate packages/metakit/test/vacuous-proof.mutations.ts` */
const tests = ['packages/metakit/test/vacuous-proof.test.ts']

export default [
  {
    name: 'checkTransition: a step no state reaches is proved like any other',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: "  if (!reachable) return done(provedVacuously('zone'))",
        replace: "  if (!reachable) return done(proved('zone'))",
      },
    ],
    tests,
  },
  {
    name: 'checkGoal: a step no state reaches is proved like any other',
    edits: [
      {
        file: '../src/abstract/check.ts',
        find: ": provedVacuously('zone')",
        replace: ': unlessDropped(state, state.entails(postGoals[0]!))',
      },
    ],
    tests,
  },
  {
    name: 'a kept proof forgets its mark',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '          ...(vacuous === undefined ? {} : { vacuous }),\n        }),',
        replace: '        }),',
      },
    ],
    tests,
  },
  {
    name: 'every True is vacuous',
    edits: [
      {
        file: '../src/abstract/support.ts',
        find: '  Verdict.True(Option.some(Verdict.Proved(tier)))\n',
        replace: '  Verdict.True(Option.some({ ...Verdict.Proved(tier), vacuous: true }))\n',
      },
    ],
    tests,
  },
]
