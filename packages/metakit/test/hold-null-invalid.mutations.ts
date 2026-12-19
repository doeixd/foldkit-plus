/**
 * Mutations proving row 289 can fail: the hold back before the write's
 * structural checks, and a refused null reported as `Evaluation`, in the
 * step and in the lowered step.
 *
 * Run: `pnpm mutate packages/metakit/test/hold-null-invalid.mutations.ts`
 */
const tests = [
  'packages/metakit/test/hold-null-invalid.test.ts',
  'packages/metakit/test/prove-optional-null-write.test.ts',
  'packages/metakit/test/schedule-step.test.ts',
]

export default [
  {
    name: 'the hold runs before the structural checks',
    edits: [
      {
        file: '../src/writeStepOrder.ts',
        find: "['Variant', 'InsideOption', 'MissingParent', 'Hold', 'Mutate']",
        replace: "['Variant', 'Hold', 'InsideOption', 'MissingParent', 'Mutate']",
      },
    ],
    tests,
  },
  {
    name: 'a refused null is Evaluation in the step',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '  refusesNull(refusal)\n    ? Why.Invalid',
        replace: '  false\n    ? Why.Invalid',
      },
    ],
    tests,
  },
  {
    name: 'a refused null is Evaluation in the lowered step',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: '!isRefusal(error) || error.at !== nullSite) throw error',
        replace: '!isRefusal(error) || error.at === error.at) throw error',
      },
    ],
    tests,
  },
  {
    name: "Abstract's replay takes no write's own Invalid as a counterexample",
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: "      : Why.$is('Invalid')(result.failure.why) &&",
        replace: "      : Why.$is('Invalid')(result.failure.why) && false &&",
      },
    ],
    tests,
  },
]
