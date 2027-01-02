/**
 * The end of a replica's counters. Its tabs tell their writes apart by `revision`
 * and an operation is named by its local sequence, so past the last number told
 * from the next a change is refused by name and nothing is saved.
 */
import { Effect, Schema } from 'effect'
import * as Durable from 'foldkit-durable'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalSequence, Sequence, documentId, replicaId, type Storage } from '../src/index.js'
import { journalExchange } from '../src/journal.js'
import { Message, Todos, closeScopes, openJournal, pendingOf, send } from './fixtures/todos.js'

afterEach(closeScopes)

const LAST = Number.MAX_SAFE_INTEGER

const saves: Array<unknown> = []
const holding = (state: object): Storage => ({
  store: { name: 'test replica', isolation: 'eventual', parentRowLock: false },
  load: () => Effect.succeed(state),
  save: next => Effect.sync(() => void saves.push(next)),
  close: Effect.void,
})
const state = (over: object) => ({
  protocolVersion: 1,
  schemaVersion: 1,
  documentId: documentId('todos'),
  replicaId: replicaId('a'),
  revision: 5,
  nextLocalSequence: 5,
  cursor: 0,
  committed: { todos: [] },
  committedIds: [],
  pending: [],
  ...over,
})
const open = (over: object) => {
  saves.length = 0
  return Effect.runPromise(Todos.openReplica(holding(state(over)), { replicaId: replicaId('a') }))
}
const milk = Message.CreatedTodo({ id: 't1', title: 'Milk' })

describe.each(['revision', 'nextLocalSequence'] as const)('a replica whose %s is', counter => {
  it('one before the last takes one change, and refuses the next', async () => {
    const replica = await open({ [counter]: LAST - 1 })
    await Effect.runPromise(replica.submit(milk))
    expect(saves).toMatchObject([{ [counter]: LAST }])
    const refused = await Effect.runPromise(
      Effect.result(replica.submit(Message.CreatedTodo({ id: 't2', title: 'Eggs' }))),
    )
    expect(refused).toMatchObject({ failure: { _tag: 'ReplicaFullError', counter } })
    expect(saves).toHaveLength(1)
    expect(Effect.runSync(replica.shared).todos).toEqual([{ id: 't1', title: 'Milk' }])
  })
})

it('a replica at its last revision refuses to dismiss, by name', async () => {
  const [refused] = await pendingOf('a', ['Milk'])
  const replica = await open({ revision: LAST, refused: [refused] })
  expect(await Effect.runPromise(Effect.result(replica.dismiss(refused!.opId)))).toMatchObject({
    failure: { _tag: 'ReplicaFullError', counter: 'revision' },
  })
  expect(saves).toEqual([])
})

it('a state whose revision is past the last does not open', async () => {
  const opened = Todos.openReplica(holding(state({ revision: LAST + 1 })), {
    replicaId: replicaId('a'),
  })
  expect(await Effect.runPromise(Effect.result(opened))).toMatchObject({
    failure: { _tag: 'InvalidReplicaHistoryError' },
  })
})

it('an exchange rejects what a full document cannot take, and still answers', async () => {
  const journal = openJournal()
  const [operation] = await pendingOf('a', ['Milk'])
  const full: typeof journal = {
    ...journal,
    append: () =>
      Effect.fail(
        new Durable.JournalFullError({
          opId: Durable.opId(operation!.opId),
          cursor: Durable.cursor(LAST),
          message: 'full',
        }),
      ),
  }
  const reply = await send(journalExchange({ sync: Todos, journal: full, principal: 'ada' }), 0, [
    operation,
  ])
  expect(reply).toMatchObject({
    rejected: [operation!.opId],
    reasons: [{ opId: operation!.opId, reason: 'The document takes no more changes' }],
    acknowledged: [],
  })
})

/** `foldkit-sync` does not import the journal's ids: a page runs its own. */
it('a sequence is the same numbers here and in foldkit-durable', () => {
  const values = [-1, -0, 0, 0.5, 1, LAST - 1, LAST, LAST + 1, NaN, Infinity, '1', null]
  const takenBy = (schema: Schema.Top) => values.filter(value => Schema.is(schema)(value))
  expect(takenBy(Sequence)).toEqual([-0, 0, 1, LAST - 1, LAST])
  expect(takenBy(Sequence)).toEqual(takenBy(Durable.Sequence))
  expect(takenBy(Sequence)).toEqual(takenBy(Durable.Cursor))
  expect(takenBy(LocalSequence)).toEqual([1, LAST - 1, LAST])
})
