// @vitest-environment node
/**
 * Why an update missed is read after it missed, from a row another write may
 * have moved since. What is answered is true of the row at one moment: where
 * the row read explains no miss, the write is judged again, and never told of
 * a precondition that held. The other write is made as the read is sent.
 * `pnpm mutate packages/remote-drizzle/test/missedWrite.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Expr, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { expect, it } from 'vitest'
import { bind, databaseLayer, writer } from '../src/index.js'

const Item = Entity.define(
  'Item',
  Schema.Struct({
    id: Schema.String,
    qty: Schema.Int,
    held: Schema.Int,
    note: Schema.String,
    revision: Schema.Int,
  }),
).pipe(
  Entity.invariant('enough', ({ after }) => Expr.lte(after.held, after.qty), {
    message: 'More held than there is',
  }),
)
const items = sqliteTable('items', {
  id: text('id').primaryKey(),
  qty: integer('qty').notNull(),
  held: integer('held').notNull(),
  note: text('note').notNull(),
  revision: integer('revision').notNull(),
})
const Db = bind({ Item }, { Item: { table: items } })

const noted = Entity.input(
  Item,
  Schema.Struct({ id: Schema.String, note: Schema.String, revision: Schema.Int }),
)
const Note = Mutation.write('Note', Write.update(noted, { id: 'id', expect: 'revision' }))
const NoteStocked = Mutation.write(
  'NoteStocked',
  Write.update(noted, { id: 'id', expect: 'revision', when: ({ row }) => Expr.gte(row.qty, 2) }),
)

/** `mutation` sent with revision 8 of a row that starts as `start`, `before` run ahead of each statement of a kind. */
const send = async (
  mutation: 'Note' | 'NoteStocked',
  start: string,
  before: { readonly update?: string; readonly select?: string },
) => {
  const client = new DatabaseSync(':memory:')
  client.exec(
    `create table items (id text primary key, qty integer not null, held integer not null, note text not null, revision integer not null);
     insert into items values ('i1', ${start})`,
  )
  let updates = 0
  const logQuery = (query: string) => {
    const kind = query.startsWith('update') ? 'update' : 'select'
    if (kind === 'update') updates++
    const other = before[kind]
    if (other !== undefined) client.exec(`update items set ${other}`)
  }
  const writes = writer<string, typeof Db.Item>(Db.Item, { revision: 'revision' })
  const answer = await Effect.runPromise(
    RemoteServer.handlers(
      RemoteServer.make({
        entities: [],
        mutations: [RemoteServer.write(Note, writes), RemoteServer.write(NoteStocked, writes)],
      }),
      'ada',
    )
      .FoldkitRemoteMutate({
        requestId: 'r1',
        mutation,
        input: { id: 'i1', note: 'mine', revision: 8 },
      })
      .pipe(
        Effect.match({
          onSuccess: () => 'landed',
          onFailure: error => error,
        }),
        Effect.provide(databaseLayer(drizzle({ client, logger: { logQuery } }))),
      ),
  )
  return { answer, updates, row: client.prepare('select note, revision from items').get() }
}

it.each(['Note', 'NoteStocked'] as const)(
  '%s lands where the row came to the revision it expects after it missed',
  async mutation => {
    expect(await send(mutation, "9, 0, '', 7", { select: 'revision = 8' })).toEqual({
      answer: 'landed',
      updates: 2,
      row: { note: 'mine', revision: 9 },
    })
  },
)

it('lands where the row came to hold the invariant it missed by', async () => {
  const sound = await send('NoteStocked', "9, 10, '', 8", { select: 'held = 0' })
  expect(sound).toMatchObject({ answer: 'landed', updates: 2 })
})

it.each(['Note', 'NoteStocked'] as const)(
  '%s is a conflict where the row moves each time, tried nine times',
  async mutation => {
    expect(
      await send(mutation, "9, 0, '', 7", { update: 'revision = 7', select: 'revision = 8' }),
    ).toMatchObject({ answer: { refusal: { _tag: 'Conflict' } }, updates: 9 })
  },
)

it('is Unmet where the row does not hold what it asks, tried once', async () => {
  expect(await send('NoteStocked', "1, 0, '', 8", {})).toMatchObject({
    answer: { refusal: { _tag: 'Unmet' } },
    updates: 1,
  })
})
