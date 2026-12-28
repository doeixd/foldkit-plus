/**
 * The readers of a rule, broken in turn, which the drawn rules must show:
 * `pnpm mutate packages/guard/test/torture-rules.mutations.ts`.
 */
const tests = ['packages/guard/test/torture-rules.test.ts']
const server = '../src/serverMembers.ts'
const condition = '../src/condition.ts'

export default [
  {
    name: 'a link a delete clears is not judged as it is left',
    edits: [{ file: server, find: 'after: all([row]) }', replace: 'after: Option.none() }' }],
    tests,
  },
  {
    name: 'a link a delete clears is not judged as it was',
    edits: [
      {
        file: server,
        find: 'before: all([row, ...unlinks.flatMap(Option.toArray)]),',
        replace: 'before: Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'the judge reads the rows as they were for those a delete unlinks',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'Model(plan, worldWithout(world, doc.id), asker)',
        replace: 'was',
      },
    ],
    tests,
  },
  {
    name: 'the judge reads the rows as they were for the row a write leaves',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'const after = Model(plan, worldAfter(world, write), asker)',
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
      {
        file: condition,
        find: 'if (Option.isNone(problem)) return rule',
        replace: 'if (problem) return rule',
      },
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
        find: 'return refusedAlone(rule.body) ? false : rule',
        replace:
          'return refusedAlone(rule.body) || within(rule.body).some(sumsPast) ? false : rule',
      },
    ],
    tests,
  },
  {
    name: 'the judge refuses a list one refused row is in, whichever other counts (seed 35665427)',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: 'refused = Option.some(error)',
        replace: 'throw error',
      },
    ],
    tests,
  },
  {
    name: 'a refused sum beside a null of the asker’s is null (#992, seed 35665427)',
    edits: [
      {
        file: '../../remote-drizzle/src/lowering.ts',
        find: "  if (!Node.$is('Call')(node) || node.op.id !== 'eq.among') return node\n",
        replace:
          "  if (!Node.$is('Call')(node)) return node\n  if (node.op.nulls === 'strict' && node.args.some(arg => Node.$is('Lit')(arg) && arg.value === null)) return Node.Lit({ value: null })\n  if (node.op.id !== 'eq.among') return node\n",
      },
    ],
    tests,
  },
  {
    name: 'the judge forgets that a write’s own rule may refuse its statement (seed 267150169)',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: '          model.change(write.of, write.k).refuses() ||\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the judge ignores the delete rule when a statement clears links (seed 169046968)',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: "  model.change('Doc', 'delete').refuses() ||\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the judge asks an update rule even when the parent authorizes clearing the link',
    edits: [
      {
        file: './torture-rules.test.ts',
        find: "by.parent === 'child' && model.change('Doc', 'link').refuses()",
        replace: "model.change('Doc', 'link').refuses()",
      },
    ],
    tests,
  },
]
