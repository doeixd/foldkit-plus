const tests = ['packages/metakit/test/transition-records.test.ts']

export default [
  {
    name: 'the step ignores a write variant record',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'variantProblem(before, computedValue, write.variant)',
        replace:
          'variantProblem(before, computedValue, Result.succeed({ checks: [], tagWrite: Option.none() }))',
      },
    ],
    tests,
  },
  {
    name: 'the step ignores the recorded input and supplied checks',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '    admitted = admits(check, read)',
        replace: '    admitted = true',
      },
    ],
    tests,
  },
  {
    name: 'a write is recorded with no state Schema',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'onNone: () => variantOf(state, write.target)',
        replace: 'onNone: () => variantOf(Option.none(), write.target)',
      },
    ],
    tests,
  },
  {
    name: 'the input is recorded as anything',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'input: checkOfSchema(inputSchema, rec.input),',
        replace: 'input: checkOfSchema(Option.none(), Option.none()),',
      },
    ],
    tests,
  },
  {
    name: 'the supplied values are checked against the input Schema',
    edits: [
      {
        file: '../src/transitionAssemble.ts',
        find: 'supplied: checkOfSchema(suppliedSchema, rec.supplied),',
        replace: 'supplied: checkOfSchema(inputSchema, rec.input),',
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
