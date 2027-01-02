const mutation = (name: string, find: string, replace: string, file = '../src/change.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/change-plan-identity.test.ts'],
})

const visible = '../src/journalVisibleKept.ts'

export default [
  {
    ...mutation(
      'the planner asks a getter for its budget',
      "snapshotBudget(partOf(options, 'budget'))",
      'snapshotBudget(options.budget)',
    ),
    tests: ['packages/metakit/test/soundness-pairs-change-kept-audit.test.ts'],
  },
  mutation(
    'rebase consults the mutable specification after planning',
    "snapshotSpecs(partOf(options, 'derived'))",
    '(options?.derived ?? {})',
    '../src/journalVisibleCore.ts',
  ),
  mutation(
    'ask a getter for the plan batch',
    "partOf(options, 'plans')",
    'options?.plans',
    '../src/journalVisibleCore.ts',
  ),
  mutation(
    'match a plan solely by derived key',
    'Node.sameTerm(pair.term, nodeOf(current))',
    'true',
    visible,
  ),
  mutation(
    'discard a plan for an independently built equivalent expression',
    'Node.sameTerm(pair.term, nodeOf(current))',
    'pair.term === nodeOf(current)',
    visible,
  ),
  mutation(
    'admit the name of a transition from another machine',
    'tagByRef.get(row.transition)',
    'tagByRef.get(row.transition) ?? row.transition.name',
    visible,
  ),
  mutation(
    'trust an unmade batch of plans',
    "provided !== undefined && !isAuthentic('change-plans', provided)",
    'false',
    visible,
  ),
  mutation('leave plan rows replaceable', 'rows: freeze(rows)', 'rows'),
  mutation('leave the selected action mutable', 'return freeze(plan)', 'return plan'),
  mutation(
    'leave the guard fallback mutable',
    'fixedAction(plan.otherwise)',
    'void plan.otherwise',
  ),
  mutation('leave the update action mutable', 'freeze(plan.change)', 'void plan.change'),
  mutation(
    'take the expression by a getter',
    'const value = dataOf(values, key)',
    'const value = Reflect.get(values, key)',
  ),
  mutation(
    'read the facts by an options accessor',
    "const factsOf = partOf(options, 'facts')",
    'const factsOf = options.facts',
  ),
  mutation(
    'freeze a caller-owned array of facts',
    'isList(facts) ? itemsOf(facts) : [facts]',
    'isList(facts) ? facts : [facts]',
  ),
]
