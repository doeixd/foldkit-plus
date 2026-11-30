/**
 * Row 80's ceilings: each mutation makes a reader decline what it decided,
 * a sound weakening no soundness check can see, and a generated test's count
 * of goals the reference shows false and the reader left `Unknown` must
 * pass its ceiling.
 * `pnpm mutate packages/metakit/test/declined.mutations.ts`
 */
const test = (name: string) => 'packages/metakit/test/' + name + '.test.ts'

export default [
  {
    name: 'the checker leaves a comparison it can refute Unknown',
    edits: [
      {
        file: '../src/abstract/interval.ts',
        find: "  if (a.lo >= b.hi) return Verdict.False()\n  return Verdict.Unknown('intervals overlap')",
        replace: "  return Verdict.Unknown('intervals overlap')",
      },
    ],
    tests: [test('goal-conformance')],
  },
  {
    name: "the prover gives up on a transition the checker refutes, where the checker's gap stands",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)',
        replace: 'if (gap !== undefined) return synchronous(gap)',
      },
    ],
    tests: [test('transition-conformance')],
  },
]
