const tests = ['packages/metakit/test/prove-hold-order.test.ts']
const file = '../src/prove/transition.ts'

export default [
  {
    name: 'assume even later keyed holds have passed',
    edits: [{ file, find: 'ask(stage.pre, stage.goals,', replace: 'ask(reachAll, stage.goals,' }],
    tests,
  },
  {
    name: 'assume the current index before checking its rows',
    edits: [
      {
        file,
        find: 'pre: [...reachSoFar],',
        replace: 'pre: [...reachSoFar, ...keysDistinct(write, i)],',
      },
    ],
    tests,
  },
  {
    name: 'forget successful keyed holds before a later Hold',
    edits: [{ file, find: 'pre: [...reachSoFar],', replace: 'pre,' }],
    tests,
  },
  {
    name: 'skip the copied row field holds',
    edits: [
      {
        file,
        find: "if (source?.sort === 'struct' && source.ast !== elementAst)",
        replace: 'if (false)',
      },
    ],
    tests,
  },
]
