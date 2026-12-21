/**
 * W12 item 82 (a): each acceptance line of the closure oracle turns red under
 * a mutation of the oracle or of the machine it reads.
 */
const oracle = './support/closureOracle.ts'
const account = './support/accountMachine.ts'
const machines = './support/closureMachines.ts'
const test = './closure-oracle.test.ts'
const tests = ['packages/metakit/test/closure-oracle.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'a request is left out of the walk',
    oracle,
    'requests.map(request => {',
    'requests.slice(0, 2).map(request => {',
  ),
  mutation(
    'the groups are not refined',
    oracle,
    'return { groups: classes, counts, splits, steps }\n    states',
    'return { groups: classes, counts, splits, steps }\n    return { groups: classes, counts, splits, steps }\n    states',
  ),
  mutation(
    'refusals are never one',
    oracle,
    'return !sameAnswer(a.failure.why, b.failure.why)',
    'return true',
  ),
  mutation('a successor outside the states is kept', oracle, 'if (next < 0)\n', 'if (next < -1)\n'),
  mutation(
    'successors are compared as whole states',
    oracle,
    'differs(request.step(left), request.step(right), sameRetained)',
    'differs(request.step(left), request.step(right), sameAnswer)',
  ),
  mutation(
    'nothing is larger than needed',
    oracle,
    'larger: Option.exists(needed, count => groups > count),',
    'larger: false,',
  ),
  mutation(
    'what is shown is not checked first',
    oracle,
    'if (!sameAnswer(shows(left), shows(right)))',
    'if (false)',
  ),
  mutation(
    'Freeze drops the status update',
    account,
    "apply: ({ state }) => [Transition.set(state.status, 'frozen')],",
    'apply: () => [],',
  ),
  mutation(
    'the verification rule is not added',
    test,
    'needsVerification ? Eq.is(state.verified, true) : Expr.lit(true),',
    'Expr.lit(true),',
  ),
  mutation(
    'a split keeps only its first request',
    oracle,
    'const trace = [request, ...later]',
    'const trace = [request]',
  ),
  mutation(
    'emitted records are ignored',
    oracle,
    '!sameAnswer(a.success.emitted, b.success.emitted) ||\n',
    '',
  ),
  mutation(
    'acceptance and refusal are one outcome',
    oracle,
    'return !sameAnswer(a.failure.why, b.failure.why)\n  return true',
    'return !sameAnswer(a.failure.why, b.failure.why)\n  return false',
  ),
  mutation(
    'any two refusals are one',
    oracle,
    'return !sameAnswer(a.failure.why, b.failure.why)',
    'return false',
  ),
  mutation(
    'the disabled emit is enabled',
    machines,
    '{ when: Eq.is(state.on, true) }),',
    '{ when: Expr.lit(true) }),',
  ),
  mutation(
    'the profile is emitted through its path',
    machines,
    "Transition.emit('Shared', { profile: state.profile })",
    "Transition.emit('Shared', { note: state.profile.note })",
  ),
  mutation(
    'rename writes nothing',
    machines,
    'apply: ({ state, input }) => [Transition.set(state.owner.name, input.name)],',
    'apply: () => [],',
  ),
  mutation(
    'a supplied value is read again for every run',
    oracle,
    'return { name, step: state => step(state, supplied) }',
    'return { name, step: state => step(state, supply()) }',
  ),
  mutation(
    'the hidden field matters to the branch',
    machines,
    'Expr.when(state.flag, { then: true, else: true })',
    'Expr.when(state.flag, { then: true, else: false })',
  ),
  mutation(
    'the branch reads no field',
    machines,
    'when: ({ state }) => Expr.when(state.flag, { then: true, else: true }),',
    'when: () => Expr.lit(true),',
  ),
  mutation(
    'a sample with no pair answers closed',
    oracle,
    "answer: 'unknown' as const,",
    "answer: 'closed' as const,",
  ),
  mutation(
    'the shown filter is not read',
    machines,
    "Eq.is(state.filter, 'all'),\n        Expr.all(Eq.is(state.filter, 'done'), Eq.is(todo.done, true)),\n        Expr.all(Eq.is(state.filter, 'active'), Eq.is(todo.done, false)),",
    'Eq.is(todo.done, true),',
  ),
  mutation(
    'the captured filter is read from the state',
    machines,
    "Eq.is(input.filter, 'all'),",
    "Eq.is(state.filter, 'all'),",
  ),
  mutation(
    'captured ids clear by what is done',
    machines,
    'Transition.removeWhere(state.todos, todo => Arr.has(input.ids, todo.id)),',
    'Transition.removeWhere(state.todos, todo => Eq.is(todo.done, true)),',
  ),
  mutation(
    'delete-by-id removes nothing',
    machines,
    'apply: ({ state, input }) => [Transition.removeWhere(state.ids, id => Eq.is(id, input.id))],\n})\nexport const Deleted',
    'apply: () => [],\n})\nexport const Deleted',
  ),
  mutation(
    'a change’s message does not tell two states apart',
    oracle,
    "if ('message' in request && !sameAnswer(request.message(left), request.message(right)))",
    'if (false)',
  ),
]
