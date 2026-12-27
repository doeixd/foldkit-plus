/**
 * Faults put back for the drawn programs of writes to find: a revision moved
 * past an invariant that reads it (fdb77e3ec), a write not held to its
 * `becomes`, a precondition left out of the statement, and, for one sent twice at once on
 * D1, a copy answered with its failure.
 * `pnpm mutate packages/remote-drizzle/test/torture-writers.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests: ['packages/remote-drizzle/test/torture-writers.test.ts'],
})

export default [
  edit(
    'the revision an update moves on is judged by nothing (fdb77e3ec)',
    'const moved = yield* movedOf(of, change.increments, change.assignments)',
    'const moved = yield* movedOf(of, increments, assignments)',
  ),
  edit(
    'an update is not held to its postcondition',
    '        const judged = judging(of, ensures)\n        const change = landing(asked)',
    '        const judged = judging(of, undefined)\n        const change = landing(asked)',
  ),
  edit(
    'an update that expects a revision drops its precondition',
    'return and(eq(idColumn(binding), id), isSentAs(binding, field, revision), ...holding)',
    'return and(eq(idColumn(binding), id), isSentAs(binding, field, revision))',
  ),
  edit(
    'D1 answers a copy that lost the race with its failure',
    'if (Option.isSome(after)) return after.value',
    '',
  ),
]
