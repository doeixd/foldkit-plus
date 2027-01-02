/**
 * Faults put back for the drawn programs of writes to find: a revision moved
 * past an invariant that reads it (fdb77e3ec), a write not held to its
 * `becomes`, a precondition left out of the statement, and, for one sent twice at once on
 * D1, a copy answered with its failure.
 * `pnpm mutate packages/remote-drizzle/test/torture-writers.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/index.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/torture-writers.test.ts'],
})

export default [
  edit(
    'judge retries against raw seed text',
    'withRefs(heldRow(row))',
    'withRefs(row)',
    './torture-writers.test.ts',
  ),
  edit(
    'guess retries even for fresh operations',
    "delivery === 'untracked' &&",
    '',
    '../../remote-server/src/memoryWriter.ts',
  ),
  edit(
    'a refused transition prevents a retry from judging the row',
    'if (!(cause instanceof QueryEvaluateError)) throw cause',
    'throw cause',
  ),
  edit(
    'the revision an update moves on is judged by nothing (fdb77e3ec)',
    'const moved = yield* movedOf(of, change.increments, change.assignments)',
    'const moved = yield* movedOf(of, increments, assignments)',
  ),
  edit(
    'an update is not held to its postcondition',
    '        const judged = judging(of, ensures)\n',
    '        const judged = judging(of, undefined)\n',
  ),
  edit(
    'an update that expects a revision drops its precondition',
    'return and(at, isSentAs(binding, field, revision), ...holding)',
    'return and(at, isSentAs(binding, field, revision))',
  ),
  edit(
    'D1 answers a copy that lost the race with its failure',
    'if (Option.isSome(after)) return after.value',
    '',
  ),
]
