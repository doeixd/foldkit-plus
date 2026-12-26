/**
 * Faults put back for the drawn journal walks to find: an id reused with other
 * content taken for a retry, a state remembered past a reset, a batch that
 * keeps its first half, and on D1 a commit
 * whose statements are sent one by one, one that lost its race and is not tried
 * again, a replica bound before the rules have passed or over
 * another actor's binding, an operation refused over its own commit, one judged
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
    'cached.last === last &&\n        cached.epoch === epoch',
    'true',
  ),
  edit(
    'a batch is not one transaction',
    'Effect.forEach(prepared, entry => commitOnce(key, entry, principal), {',
    'Effect.forEach(prepared, entry => sql`COMMIT`.pipe(Effect.andThen(sql`BEGIN`), Effect.andThen(commitOnce(key, entry, principal))), {',
  ),
  edit(
    'a commit that lost its race on D1 is not tried again',
    'while: error => isSqlError(error) && isConstraintViolation(error),',
    'while: () => false,',
  ),
  edit(
    'a replica is bound before the rules have passed',
    'binds = bound.length === 0\n',
    'binds = bound.length === 0\n        if (binds) yield* sql`INSERT INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`\n        binds = false\n',
  ),
  edit(
    'a binding another actor made meanwhile is passed over',
    'sql`INSERT INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`',
    'sql`INSERT OR IGNORE INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`',
  ),
  edit(
    'the statements of a commit on D1 are sent one by one',
    'yield* sql.batch([\n        known',
    'yield* (d1 ? <A, E>(each: ReadonlyArray<Effect.Effect<A, E>>) => Effect.all(each) : sql.batch)([\n        known',
  ),
  edit(
    'an operation is refused over its own commit',
    'found.length > 0 ? unit : Effect.fail(refused)',
    'found.length < 0 ? unit : Effect.fail(refused)',
  ),
  edit(
    'an append judged before a reset is written after it',
    '          : stillIn(key, epoch),',
    '          : sql`SELECT 1`,',
  ),
  edit(
    'a lower compaction takes the floor back',
    'compact_before = MAX(compact_before, ${through})',
    'compact_before = ${through}',
  ),
]
