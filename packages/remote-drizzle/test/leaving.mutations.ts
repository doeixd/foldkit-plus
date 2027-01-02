/**
 * What an update must leave, each step of judging it broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/leaving.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/leaving.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests,
})

export default [
  edit(
    'an update takes a row its rule refuses, where what it leaves is right',
    '                ...required,\n                ...targets.map(({ exists }) => exists),',
    '                ...targets.map(({ exists }) => exists),',
  ),
  edit(
    'a synchronous driver keeps what fails',
    'if (held(database, asked).all().length === 0) throw asked',
    '',
  ),
  edit('an asynchronous driver keeps what fails', 'if (!holds) throw asked', ''),
  edit(
    'D1 keeps what fails, without a ledger',
    `                update(database),
                ...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
              ]),`,
    `                update(database),
              ]),`,
  ),
  edit(
    'D1 keeps what fails, with one',
    `...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
                  database.run(recording),`,
    'database.run(recording),',
  ),
  edit(
    'D1 judges the row before it is written',
    `                update(database),
                ...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
              ]),`,
    `                ...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
                update(database),
              ]),`,
  ),
  edit('D1 judges a row no update wrote', 'case when changes() = 0 or exists', 'case when exists'),
  edit('a synchronous driver undoes nothing', 'database.run(sql`rollback to ${STEP}`)', ''),
  edit(
    'a savepoint is left open',
    '    const done = body()\n    database.run(sql`release ${STEP}`)',
    '    const done = body()',
  ),
  edit('the row is looked for at its old id', '          id: leftAt,\n', '          id,\n'),
  edit(
    'an update of nothing is not held to what it leaves',
    'where: and(where, ...leaving.map(({ holds }) => holds)),',
    'where,',
  ),
  edit(
    'an update of nothing its rule refused is told as a miss',
    'yield* refusedBy(id, asLeft, leftHolding)',
    '',
  ),
  edit(
    'a target not there is told apart from one out of reach',
    'error instanceof RemoteServerError ? error : refusal',
    'error',
  ),
  edit(
    'a driver without transactions is asked for one',
    "if (hasNoTransactions(database) || typeof database.transaction !== 'function') {",
    'if (false) {',
  ),
]
