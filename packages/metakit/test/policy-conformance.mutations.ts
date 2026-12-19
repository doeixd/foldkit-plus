const tests = ['packages/metakit/test/policy-conformance.test.ts']

// Each policy reader made to answer wrongly; the generated sweep must find each.
export default [
  {
    name: 'Policy.checkImplication asks whether From entails itself',
    edits: [
      {
        file: '../src/policyChecks.ts',
        find: '  const verdict = state.entails(toRule.node)\n',
        replace: '  const verdict = state.entails(fromRule.node)\n',
      },
    ],
    tests,
  },
  {
    name: 'Policy.checkConsistent calls a rule dead where its facts propagate',
    edits: [
      {
        file: '../src/policyChecks.ts',
        find: '  if (!state.propagate()) {',
        replace: '  if (state.propagate()) {',
      },
    ],
    tests,
  },
  {
    name: 'Prove.policyImplies assumes To instead of From',
    edits: [
      {
        file: '../src/prove/policy.ts',
        find: '      policySlices(pol, [from.node, to.node]),\n      [from.node],\n      [to.node],',
        replace:
          '      policySlices(pol, [from.node, to.node]),\n      [to.node],\n      [to.node],',
      },
    ],
    tests,
  },
  {
    name: 'Prove.policyConsistent calls a rule nothing satisfies reachable',
    edits: [
      {
        file: '../src/prove/policy.ts',
        find: '        True: () => Verdict.False(Option.none()),',
        replace: "        True: () => Verdict.True(Option.some(Verdict.Proved('concrete'))),",
      },
    ],
    tests,
  },
  {
    name: 'Prove.policyConsistent calls a reachable rule dead',
    edits: [
      {
        file: '../src/prove/policy.ts',
        find: "        False: () => Verdict.True(Option.some(Verdict.Proved('concrete'))),",
        replace: '        False: () => Verdict.False(Option.none()),',
      },
    ],
    tests,
  },
  {
    name: 'boundary: the sweep skips equality on opaque values, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    plainOption,\n    opaqueEquality,\n  ]',
        replace: '    plainOption,\n  ]',
      },
    ],
    tests,
  },
]
