/**
 * What `Journal` does with a record its caller made:
 * `pnpm mutate packages/metakit/test/journal-ingress.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-ingress.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'the migrations are read where each is used',
    'journalMigrate',
    "const { value: held } = ownList('migrations', migrations)",
    'const held = (void ownList, migrations)',
  ),
  each(
    'what they were supplied is asked for at each',
    'journalMigrate',
    'runs[each]!(state, table)',
    '(void runs, prepareRun(mm.state, options?.supplied?.[each])(state, table))',
  ),
  each(
    'a budget is read for each limit',
    'journalVerify',
    'ownBudget(options.budget)',
    'ownBudget({ steps: options.budget.steps, evaluations: options.budget.evaluations })',
  ),
  each(
    'a policy is read again',
    'journalOps',
    'const policy = makeRetention(options?.policy)',
    'const policy = (void makeRetention(options?.policy), makeRetention(options?.policy))',
  ),
  each(
    'a store’s segments are read again',
    'journalSegment',
    '    const segment: unknown = segments[i]',
    '    const segment: unknown = (void segments[i], segments[i])',
  ),
  each(
    'a pending command’s arm is in the error',
    'journalPending',
    '      if (!isArm(machine, arm)) {\n        return yield* new HistoryEncodeError',
    '      if ((void isArm, false)) {\n        return yield* new HistoryEncodeError',
  ),
  each(
    'an arm that is no text is in the refusal',
    'historyUpcastInput',
    "if (typeof arm !== 'string') throw new Error('command.arm must be a text')",
    '',
  ),
  each(
    'any fidelity is reported',
    'historyRunnerInput',
    "if (fidelity !== 'full' && fidelity !== 'state-only')",
    'if (fidelity === undefined)',
  ),
  each(
    'a write of another shape is in the error',
    'journalOps',
    'if (!every(copied, isWrite))',
    'if (!every(copied, (write): write is ObservedWrite => (void isWrite, write !== copied)))',
  ),
]
