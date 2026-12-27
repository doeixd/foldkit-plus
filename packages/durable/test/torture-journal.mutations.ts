/**
 * Faults put back for the drawn journal walks to find: an id reused with other
 * content taken for a retry, a state remembered past a reset, a batch that
 * keeps its first half, and on D1 a commit
 * whose statements are sent one by one, one that lost its race and is not tried
 * again, a replica bound before the rules have passed or over
 * another actor's binding, a decision read in several round trips, one judged
 * before a reset and written after it, and a floor taken back by a lower
 * compaction.
 * `pnpm mutate packages/durable/test/torture-journal.mutations.ts`.
 */
const tests = ['packages/durable/test/torture-journal.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/journal.ts', find, replace }],
  tests,
})

export default [
  edit(
    'an id reused with other content is a retry',
    '? row.payload_hash === payloadHash',
    '? row.payload_hash !== undefined',
  ),
  edit(
    'a remembered state is known by its cursors alone',
    ' AND (SELECT op_id FROM operations WHERE key = d.key AND sequence = d.cursor) IS ${cached.last} AND (SELECT epoch FROM epochs WHERE key = d.key) IS ${cached.epoch})`',
    ')`',
  ),
  edit(
    'a batch is not one transaction',
    'Effect.forEach(prepared, entry => commitPrepared(key, entry, principal, working), {',
    'Effect.forEach(prepared, entry => sql`COMMIT`.pipe(Effect.andThen(sql`BEGIN`), Effect.andThen(commitPrepared(key, entry, principal, working))), {',
  ),
  edit(
    'a rolled-back prefix is visible to a later transaction',
    'const pending = working.state',
    'const pending = working.state; if (pending !== undefined) current.set(key, pending)',
  ),
  edit(
    'cache entries escape a savepoint before the outer commit',
    'const remember = (key: string, state: Current) =>\n    sql.afterCommit(',
    'const remember = (key: string, state: Current) =>\n    Effect.asVoid(',
  ),
  edit(
    'a commit that lost its race on D1 is not tried again',
    'while: error => isSqlError(error) && isConstraintViolation(error),',
    'while: () => false,',
  ),
  edit(
    'a replica is bound before the rules have passed',
    'const binds = replica !== null && bound.length === 0\n',
    'const binds = false\n      if (replica !== null && bound.length === 0) yield* sql`INSERT INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`\n',
  ),
  edit(
    'a binding another actor made meanwhile is passed over',
    'sql`INSERT INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`',
    'sql`INSERT OR IGNORE INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`',
  ),
  edit(
    'the statements of a commit on D1 are sent one by one',
    '(isD1Client(sql) ? sql.batch(statements) : Effect.all(statements))',
    '(statements.some(each => !each.compile()[0].startsWith("SELECT")) ? Effect.all(statements) : isD1Client(sql) ? sql.batch(statements) : Effect.all(statements))',
  ),
  edit(
    'what a decision reads on D1 is asked one by one',
    '(isD1Client(sql) ? sql.batch(statements) : Effect.all(statements))',
    '(isD1Client(sql) && statements.some(each => !each.compile()[0].startsWith("SELECT")) ? sql.batch(statements) : Effect.all(statements))',
  ),
  edit(
    'a replay names an epoch read apart from its snapshot',
    '          epoch: state.epoch,\n          cursor: state.cursor,',
    '          epoch: yield* epoch(key),\n          cursor: state.cursor,',
  ),
  edit(
    'an append judged before a reset is written after it',
    ': stillIn(key, epoch),',
    ': sql`SELECT 1`,',
  ),
  edit(
    'a lower compaction takes the floor back',
    'compact_before = MAX(compact_before, ${through})',
    'compact_before = ${through}',
  ),
]
