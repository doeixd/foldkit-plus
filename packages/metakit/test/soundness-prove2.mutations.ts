/**
 * Mutation specification for the provers' second soundness pass
 * (`docs/design/metakit/probes/soundness-prove2-2026-12-11.md`). Run in one
 * command:
 *   pnpm mutate packages/metakit/test/soundness-prove2.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-prove2.test.ts']
const generated = [
  'packages/metakit/test/goal-conformance.test.ts',
  'packages/metakit/test/policy-conformance.test.ts',
]

export default [
  {
    name: 'H1: an empty interval bounds its term, so the zone is contradictory',
    edits: [
      {
        file: '../src/abstract/entail.ts',
        find: '      if (Interval.isBottom(iv)) continue\n',
        replace: '',
      },
    ],
    tests: [...tests, ...generated],
  },
  {
    name: 'H1: an empty interval of an operand bounds the sum or difference it is in',
    edits: [
      {
        file: '../src/abstract/entail.ts',
        find: '        return Interval.isBottom(iv) ? Interval.top : iv',
        replace: '        return iv',
      },
    ],
    tests: [...tests, ...generated],
  },
  {
    name: 'M1: a conditional is decided again inside the propagation its own condition starts',
    edits: [
      {
        file: '../src/abstract/state.ts',
        find: '      if (splitting.has(node)) return unsplit()\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "a kept proof's key leaves out the evaluator's version",
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '      assumptions: { ...subject.assumptions, evaluation: EVALUATION_VERSION },',
        replace: '      assumptions: subject.assumptions,',
      },
    ],
    tests,
  },
]
