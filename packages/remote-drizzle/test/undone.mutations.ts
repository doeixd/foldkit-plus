/**
 * A write Postgres undid for another one that is told as a failure, or run again where it must
 * not be: `pnpm mutate packages/remote-drizzle/test/undone.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/index.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/undone.test.ts'],
})

export default [
  ...['insert(asked)', 'update(asked)', 'delete(asked)'].map(call =>
    edit(
      `its ${call} runs once at read committed`,
      `whole(made.${call}`,
      `(each => each)(made.${call}`,
    ),
  ),
  edit(
    'a write is run again in a transaction its handler opened',
    'isPostgresTransaction(database) ? write : untilUndisturbed(write, alsoUndone)',
    'untilUndisturbed(write, alsoUndone)',
    '../src/serializable.ts',
  ),
  edit(
    'a lock_timeout is run past',
    "['40001', '40P01']",
    "['40001', '40P01', '55P03']",
    '../src/serializable.ts',
  ),
  edit(
    'a row linked since is a failure',
    ' || (yield* alsoUndone(failed.value))',
    '',
    '../src/serializable.ts',
  ),
  edit(
    'a delete refused by a key that restricts is an incident',
    "['23503', '23001']",
    "['23503']",
    '../src/linkGone.ts',
  ),
  edit(
    'any foreign key is one of a declared relation',
    'for (const pointer of pointers)\n        if (yield* holds(database, failed.value, pointer.table, pointer)) return true\n      return false',
    'void database\n      return true',
    '../src/linkGone.ts',
  ),
  edit(
    'a link to a row that goes with the one deleted is not known',
    'onSome: ({ steps }) => steps.map(step => step.binding),',
    'onSome: () => [],',
  ),
  edit(
    'a relation that restricts is not known',
    '[...cascades, ...restricts, ...clears].map(({ owner, column })',
    '[...cascades, ...clears].map(({ owner, column })',
  ),
]
