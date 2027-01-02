const tests = ['packages/metakit/test/prove-hold-literal.test.ts']
const file = '../src/prove/transition.ts'

export default [
  {
    name: 'check a whole literal only at its root',
    edits: [
      {
        file,
        find: 'const stored = plan.hold(value, NothingStood)',
        replace: 'const stored = value',
      },
    ],
    tests,
  },
  {
    name: 'require an unselected literal arm to pass its hold',
    edits: [
      {
        file,
        find: 'reader.branch(value, arm(value.then), arm(value.otherwise))',
        replace: 'conjoin([arm(value.then), arm(value.otherwise)])',
      },
    ],
    tests,
  },
  {
    name: 'skip literal holds beside record constructors',
    edits: [
      {
        file,
        find: 'literal: each => literalHoldGoal(held, each, destination)',
        replace: 'literal: () => lit(true)',
      },
    ],
    tests,
  },
]
