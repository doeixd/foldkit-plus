/**
 * Three asks of the kernel, broken in turn: `Pairs.commutes` reading
 * negation, `Transition.step` taking foreign implementations, and a total
 * refused past the safe range:
 *   `pnpm mutate packages/metakit/test/kernel-asks.mutations.ts`
 */
const machine = '../src/machineRun.ts'
const aggregates = '../src/aggregatesRun.ts'

const tests = ['packages/metakit/test/kernel-asks.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'commutes: a negated amount is not an integer the checker reads',
    '../src/transitionWrites.ts',
    "node.op.id === 'num.neg'",
    "node.op.id === 'num.negated'",
  ),
  mutation(
    'commutes: a negated amount keeps the interval of the amount',
    '../src/transitionWrites.ts',
    ': Option.map(integerOf(transition, operand), Interval.neg)',
    ': integerOf(transition, operand)',
  ),
  mutation(
    'step: a guard and the written values are evaluated with no foreign implementations',
    '../src/transitionRun.ts',
    '(node, env) => evalNode(node, env, options?.foreign),',
    '(node, env) => evalNode(node, env),',
  ),
  mutation(
    'run: the options are dropped before the step',
    '../src/transitionRun.ts',
    'Result.map(step(transition, state, input, ...args), s => s.state)',
    'Result.map(step(transition, state, input, args[0] as never), s => s.state)',
  ),
  mutation(
    'dispatch: the options are not given to the step',
    machine,
    'step(transition, state, message.input, supplied, options)',
    'step(transition, state, message.input, supplied)',
  ),
  mutation(
    'update: the options are not given to dispatch',
    machine,
    'Result.match(dispatch<State, Transitions, M>(machine, state, message, ...args), {',
    'Result.match(dispatch<State, Transitions, M>(machine, state, message, ...([] as unknown as typeof args)), {',
  ),
  mutation(
    'aggregate: the total past the range is refused only above',
    aggregates,
    'if (total > SAFE_TOTAL || total < -SAFE_TOTAL) {',
    'if (total > SAFE_TOTAL) {',
  ),
  mutation(
    'aggregate: evaluate over rows does not check its total',
    // `evaluate` is the kernel's `sum` (#706), whose total this is.
    '../src/ops/folds.ts',
    'exact <= BigInt(Number.MAX_SAFE_INTEGER) && exact >= BigInt(-Number.MAX_SAFE_INTEGER)',
    'true',
  ),
  mutation(
    'aggregate: a delta takes the total past the range unchecked',
    aggregates,
    '): A => exactTotal(aggregate, [total, delta]) as A',
    '): A => (total + delta) as A',
  ),
]
