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
    'const held = [...migrations]',
    'const held = migrations',
  ),
  each(
    'what they were supplied is asked for at each',
    'journalMigrate',
    'given[crossings.length]',
    '(void given, options?.supplied?.[crossings.length])',
  ),
  each(
    'a budget is read for each limit',
    'journalVerify',
    'const { steps, evaluations } = options.budget',
    'const { steps } = options.budget\n    const { evaluations } = options.budget',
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
    'historyMigrate',
    "if (typeof arm !== 'string') throw new Error('command.arm must be a text')",
    '',
  ),
  each(
    'any fidelity is reported',
    'journalVerify',
    "if (fidelity !== 'full' && fidelity !== 'state-only')",
    'if (fidelity === undefined)',
  ),
  each(
    'a write of another shape is in the error',
    'journalOps',
    'if (!isArray(copied) || !every(copied, isWrite))',
    'if ((void isWrite, void every, !isArray(copied)))',
  ),
]
