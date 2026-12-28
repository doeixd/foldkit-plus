const tests = ['packages/metakit/test/abstract-option-goals.test.ts']

export default [
  {
    name: 'the checker reads a negated presence claim as the positive one',
    edits: [
      {
        file: '../src/abstract/ops.ts',
        find: 'negated(state.decide(args[0]!))',
        replace: 'state.decide(args[0]!)',
      },
    ],
    tests,
  },
  {
    name: 'a goal reads the presence flag before the guarded write',
    edits: [
      {
        file: '../src/abstract/check.ts',
        find: 'nextAfterRead(goal, stateSchema.ast, writes)',
        replace: 'nextAfterRead(goal, stateSchema.ast, [])',
      },
    ],
    tests,
  },
]
