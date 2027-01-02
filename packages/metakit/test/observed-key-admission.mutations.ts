const tests = ['packages/metakit/test/observed-key-admission.test.ts']

export default [
  {
    name: 'a portable plan hides the receiving Schema',
    edits: [
      {
        file: '../src/transitionObserve.ts',
        find: 'const plan = schema === undefined ? options?.plan : livePlanOf(schema)',
        replace:
          'const plan = options?.plan ?? (schema === undefined ? undefined : livePlanOf(schema))',
      },
    ],
    tests,
  },
  {
    name: 'matching selectors override destination key admission',
    edits: [
      {
        file: '../src/transitionObservePlan.ts',
        find: '(declaration === undefined || value.structured === declaration)',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a portable selector needs a live declaration to reuse its index',
    edits: [
      {
        file: '../src/transitionObservePlan.ts',
        find: '(declaration === undefined || value.structured === declaration)',
        replace: 'value.structured === declaration',
      },
    ],
    tests,
  },
]
