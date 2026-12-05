const tests = ['packages/metakit/test/transition-records.test.ts']

export default [
  {
    name: 'the step ignores a write variant record',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'variantRefusal(state, target, computedValue, write.variant)',
        replace:
          'variantRefusal(state, target, computedValue, Result.succeed({ checks: [], tagWrite: Option.none() }))',
      },
    ],
    tests,
  },
  {
    name: 'the step ignores the input check',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'if (!admits(transition.accepts.input, input)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a write is recorded with no state Schema',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'variant: variantOf(state, write.target)',
        replace: 'variant: variantOf(Option.none(), write.target)',
      },
    ],
    tests,
  },
  {
    name: 'the input is recorded as anything',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'input: checkOfSchema(parts.inputSchema),',
        replace: 'input: checkOfSchema(Option.none()),',
      },
    ],
    tests,
  },
  {
    name: 'the supplied values are checked against the input Schema',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'supplied: checkOfSchema(parts.suppliedSchema),',
        replace: 'supplied: checkOfSchema(parts.inputSchema),',
      },
    ],
    tests,
  },
  {
    name: 'the bundle encoder ignores a write variant record',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: 'if (Result.isFailure(walked)) return Result.fail(`"${formatPath(target)}" ${walked.failure}`)',
        replace: 'if (Result.isFailure(walked)) return Result.succeed([])',
      },
    ],
    tests,
  },
  {
    name: 'a decoded bundle is held to no variant its env gives',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: 'variant: variantOf(Option.some(state.ast), w.target),',
        replace: 'variant: Result.succeed({ checks: [], tagWrite: Option.none() }),',
      },
    ],
    tests: ['packages/metakit/test/bundle-721-unwritable.test.ts'],
  },
]
