/**
 * Holes in the Tier 3 checker's connectives the generated compound goals
 * must find: `pnpm mutate packages/metakit/test/goal-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/goal-conformance.test.ts']

export default [
  {
    name: 'and: a conjunction is True where its left side is',
    edits: [
      {
        file: '../src/abstract/support.ts',
        find: '    False: no => no,\n    True: () => right,',
        replace: '    False: no => no,\n    True: yes => yes,',
      },
    ],
    tests,
  },
  {
    name: 'or: the case split assumes the left side instead of refuting it',
    edits: [
      {
        file: '../src/abstract/ops.ts',
        find: '      otherwise.refute(a)',
        replace: '      otherwise.assume(a)',
      },
    ],
    tests,
  },
  {
    name: 'not: the negation of a goal false everywhere is False',
    edits: [
      {
        file: '../src/abstract/support.ts',
        find: "    True: refuted,\n    False: () => proved('zone'),",
        replace: '    True: refuted,\n    False: refuted,',
      },
    ],
    tests,
  },
  {
    name: 'boundary: the sweep skips the fold that reads its own list, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    foldReadsOwnList,\n    transportedFact,\n',
        replace: '    transportedFact,\n',
      },
    ],
    tests,
  },
]
