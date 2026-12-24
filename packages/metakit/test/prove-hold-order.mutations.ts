const tests = ['packages/metakit/test/prove-hold-order.test.ts']
const file = '../src/prove/transition.ts'

export default [
  {
    name: 'skip the source hold beneath append',
    edits: [{ file, find: '...sourceGoals(args[0]),', replace: '' }],
    tests,
  },
  {
    name: 'skip the source hold beneath replacement',
    edits: [{ file, find: '...sourceGoals(base),', replace: '' }],
    tests,
  },
  {
    name: 'skip the source hold beneath move and set edits',
    edits: [
      {
        file,
        find: 'return args[0] === undefined ? [] : sourceGoals(args[0])',
        replace: 'return []',
      },
    ],
    tests,
  },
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
        find: "(source?.sort === 'struct' && source.ast !== elementAst)",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'skip constructed rows before indexing',
    edits: [{ file, find: 'if (isRecordWrite(element, []))', replace: 'if (false)' }],
    tests,
  },
  {
    name: 'trust every producer hold at a different destination',
    edits: [{ file, find: 'if (holdCompatible(hold, receiver)) return []', replace: 'return []' }],
    tests,
  },
  {
    name: 'reject matching computed field holds as different',
    edits: [{ file, find: 'if (holdCompatible(hold, receiver)) return []', replace: '' }],
    tests,
  },
]
