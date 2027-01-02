/**
 * A serializable writer that is not, or that answers a race as a failure:
 * `pnpm mutate packages/remote-drizzle/test/serializable.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/serializable.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/serializable.test.ts'],
})

export default [
  edit(
    'its transaction is opened at the database’s level',
    "transacting(database, write, { isolationLevel: 'serializable' })",
    'transacting(database, write, {} as never)',
  ),
  ...['update', 'insert', 'delete'].map(method =>
    edit(
      `its ${method} runs outside one`,
      `whole(made.${method}(asked)`,
      `(each => each)(made.${method}(asked)`,
      '../src/index.ts',
    ),
  ),
  edit('a race is told as a failure', 'yield* undone ?', 'yield* undone && false ?'),
  edit(
    'a race is run again far longer',
    'Schedule.upTo({ times: 8 })',
    'Schedule.upTo({ times: 12 })',
  ),
  edit(
    'a race is run again at once',
    "Schedule.exponential('4 millis').pipe(Schedule.jittered, ",
    'Schedule.forever.pipe(',
  ),
  edit('its pauses do not grow', "Schedule.exponential('4 millis')", "Schedule.spaced('4 millis')"),
  edit('a write given up does not say how often it ran', 'writeUndone(attempts,', 'writeUndone(1,'),
  edit('its pauses are not drawn', 'Schedule.jittered, ', ''),
  edit(
    'it pauses inside its transaction',
    "transacting(database, write, { isolationLevel: 'serializable' })",
    "transacting(database, Effect.onError(write, () => Effect.sleep('4 millis')), { isolationLevel: 'serializable' })",
  ),
  edit('a deadlock is no race', "['40001', '40P01']", "['40001']"),
  edit(
    'any failure is a race',
    "if ('code' in at && RACED.has(String(at.code))) return true",
    "if ('code' in at) return true",
  ),
  edit(
    'an attempt run again is reported',
    'write.pipe(Effect.provideService(Diagnostics.Reporter, held.report))',
    'write',
  ),
  edit(
    'the last attempt is not reported',
    'for (const said of reported) yield* Diagnostics.report(said)',
    '',
  ),
  edit('a lower level is written at', "level === 'serializable'", 'true'),
  edit(
    'a transaction given is not known for one',
    'if (isPostgresTransaction(database))',
    'if (false)',
  ),
  edit(
    'a driver with no transactions is asked for one',
    'if (hasNoTransactions(database))',
    'if (false)',
  ),
]
