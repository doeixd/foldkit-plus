/**
 * Row 199's changes to change plans, broken in turn:
 * `pnpm mutate packages/metakit/test/review-item3.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/review-item3.test.ts',
  'packages/metakit/test/item3.test.ts',
  'packages/metakit/test/item21.test.ts',
]

const edit = (name: string, find: string, replace: string, file: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const linear = '../src/changeLinear.ts'
const plan = '../src/changePlan.ts'

export default [
  // A: exact means integer by positive Schema evidence.
  edit(
    'a Schema that shows nothing is taken to hold no number',
    '    return noNumber\n  return nothing',
    '    return noNumber\n  return noNumber',
    linear,
  ),
  edit(
    'a fraction literal is taken as an integer',
    '      ? { integers: Number.isInteger(ast.literal), numbers: true }',
    '      ? { integers: true, numbers: true }',
    linear,
  ),
  edit(
    'a fraction in an enum is taken as an integer',
    "        typeof value === 'number' ? { integers: Number.isInteger(value), numbers: true } : noNumber,",
    "        typeof value === 'number' ? { integers: true, numbers: true } : noNumber,",
    linear,
  ),
  edit(
    'an integer literal is not taken as one',
    '      ? { integers: Number.isInteger(ast.literal), numbers: true }',
    '      ? { integers: false, numbers: true }',
    linear,
  ),
  edit(
    'the decider is told a guard conjunct over reals',
    '          .filter(conjunct => exact(conjunct) && !isTrue(conjunct))',
    '          .filter(conjunct => !isTrue(conjunct))',
    plan,
  ),
  // D: the budget counts every question, admission included.
  edit(
    'an admission question is asked past the budget',
    '    if (Option.isSome(over)) return Effect.succeed(Verdict.Unknown(over.value))',
    "    if (Option.isSome(over) && about === 'values') return Effect.succeed(Verdict.Unknown(over.value))",
    plan,
  ),
  edit(
    'the budget of milliseconds is never spent',
    '  if (budget.millis !== undefined && millis >= budget.millis)',
    '  if (false)',
    plan,
  ),
  edit(
    'an admission question is reported as one about the values',
    '    step.asked[about]++',
    '    step.asked.values++',
    plan,
  ),
  // D8: the decider reads supplied values.
  edit(
    'the decider is not told the supplied Schema',
    '      supplied: step.transition.suppliedSchema,',
    '      supplied: Option.none(),',
    plan,
  ),
  // E: a stored proof is keyed by every slice it reads.
  edit(
    'a kept answer is served for another supplied Schema',
    'Schema.Struct(Object.fromEntries(slicesOf(question).map(',
    'Schema.Struct(Object.fromEntries(slicesOf(question).slice(0, 2).map(',
    '../src/prove/change.ts',
  ),
  // D10: no update by rows where the list is replaced whole.
  edit(
    'a list replaced whole is updated by its rows',
    '  return fromOwn(write.value.node)',
    '  return true',
    '../src/changeRules.ts',
  ),
  // C: one function applies every action.
  edit(
    'an update by a term keeps the value held',
    '          return (step.held + amount) as A',
    '          return step.held',
    '../src/change.ts',
  ),
]
