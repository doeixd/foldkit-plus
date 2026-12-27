/**
 * The readers of a rule, broken in turn, which the drawn rules must show:
 * `pnpm mutate packages/guard/test/torture-rules.mutations.ts`.
 */
const tests = ['packages/guard/test/torture-rules.test.ts']
const server = '../src/serverMembers.ts'
const condition = '../src/condition.ts'

export default [
  {
    name: 'the judge reads the rows as they were for the row a write leaves',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'const after = Model(plan, worldAfter(world, write), asker, reader)',
        replace: 'const after = before',
      },
    ],
    tests,
  },
  {
    name: 'the row stored is the row shown',
    edits: [
      {
        file: '../../remote-drizzle/src/index.ts',
        find: 'StoredRow.read(stored[index]!, judged, unsure[index])',
        replace: 'StoredRow.read(row, judged, unsure[index])',
      },
    ],
    tests,
  },
  {
    name: 'an update is not judged over the row it leaves',
    edits: [
      {
        file: server,
        find: 'const leaving = yield* rowRule(rules.row, after, principal)',
        replace: 'const leaving = yield* rowRule(rules.row, before, principal)',
      },
    ],
    tests,
  },
  {
    name: '`may` answers a rule over a member its reader is not shown',
    edits: [
      {
        file: server,
        find: 'dependencies.get(condition)!.some(member => hidden.has(member)) ||',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: '`may` answers a rule that tells a hidden link from none',
    edits: [
      {
        file: server,
        find: ' ||\n            tellsOfHidden(condition, row)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a value of the asker’s no database takes is read',
    edits: [
      { file: condition, find: 'if (refusesInput(condition, input)) return never', replace: '' },
    ],
    tests,
  },
  {
    name: 'the judge finds null in an empty list to be null (seed 10258632)',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: "if (term.op === 'in' && right?.length === 0) return false",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the judge takes a null in a list for a value',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'right.includes(left) ? true : right.includes(null) ? null : false',
        replace: 'right.includes(left)',
      },
    ],
    tests,
  },
  {
    name: 'the judge lets a sum of a column refuse the whole statement (seed 26935326)',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'term.args.every(each => constant(each) !== null) &&',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the judge finds a sum past the safe range null on every row',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: "if (each.k === 'row') {\n        try {",
        replace: "if (each.k === 'row') {\n        if (pastSafe(each)) return null\n        try {",
      },
    ],
    tests,
  },
]
