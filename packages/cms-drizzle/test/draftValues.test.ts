/**
 * A draft whose fields JSON or a store writes otherwise than the form holds them
 * (a number, a bigint and dates), through the real editor and
 * the real server over SQLite: saved, read back, edited and published.
 */
import { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { Cms } from 'foldkit-cms'
import { Entity } from 'foldkit-entity'
import { Form, Input } from 'foldkit-form'
import { Guards } from 'foldkit-guard'
import { GuardPolicy } from 'foldkit-guard/policy'
import { Mutation, Remote, RemoteClient } from 'foldkit-remote'
import { DrizzleDatabase, bind, databaseLayer } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import { Surface } from 'foldkit-surface'
import { defineMessageUnion } from 'foldkit/message'
import { expect, it } from 'vitest'
import { CmsServer, Transaction, sqliteSchema, sqliteTables } from '../src/index.js'

const meetings = sqliteTable('meetings', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  seats: text('seats').notNull(),
  budget: text('budget').notNull(),
  starts: text('starts').notNull(),
  ends: integer('ends', { mode: 'timestamp_ms' }).notNull(),
})
const MeetingInput = Schema.Struct({
  title: Schema.String,
  seats: Schema.NumberFromString,
  budget: Schema.BigIntFromString,
  starts: Schema.DateFromString,
  ends: Schema.Date,
})
const Meeting = Entity.define(
  'Meeting',
  Schema.Struct({ id: Schema.String, ...MeetingInput.fields }),
).pipe(Cms.roles({ label: 'title' }))
const Whole = Input.kind('Whole', {
  draft: 'text',
  parse: draft => (/^\d+$/.test(draft) ? BigInt(draft) : undefined),
})
const Moment = Input.kind('Moment', {
  draft: 'text',
  parse: draft => (Number.isNaN(Date.parse(draft)) ? undefined : new Date(draft)),
  format: value => (value instanceof Date ? value.toISOString() : ''),
})
const MeetingForm = Form.make('MeetingForm', Entity.input(Meeting, MeetingInput), {
  inputs: {
    seats: Input.number(),
    budget: Whole.of({}),
    starts: Moment.of({}),
    ends: Moment.of({}),
  },
  debounce: 0,
})
const Meetings = Cms.content('meetings', {
  entity: Meeting,
  form: MeetingForm,
  publish: {
    create: Mutation.make('CreateMeeting', { Input: MeetingInput, Output: { id: Schema.String } }),
    update: Mutation.make('UpdateMeeting', {
      Input: { ...MeetingInput.fields, id: Schema.String },
      Output: {},
    }),
  },
  words: { one: 'meeting', many: 'meetings' },
})
const editors = {
  same: Cms.editor('MeetingEditor', { content: Meetings, rest: 0 }),
  // The form has moved on, so a draft of the one above is filled in from its values.
  moved: Cms.editor('MeetingEditor', { content: Meetings, rest: 0, version: '2' }),
}

const Slot = Bundle.declare(editors.same.bundle, 'editor')
const Model = Schema.Struct({ remote: Remote.Model, ...Slot.fields })
type Model = typeof Model.Type
const Message = defineMessageUnion({
  ...Remote.messages,
  ...Slot.cases,
  Opened: { entry: Schema.String },
  Created: { entry: Schema.String },
  Nudged: {},
})
type Message = typeof Message.Type
const App = Surface.application({ Model, Message })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Meeting, ...Object.values(Cms.Entities)],
  mutations: [...Cms.operations],
})

const Author = Schema.Struct({ name: Schema.String })
type Principal = Option.Option<typeof Author.Type>
const G = Guards.declare('Drafts', Author, guard => ({ isAuthor: guard.principal() }), {
  key: author => author.name,
  unguarded: 'allow',
})
const Policy = GuardPolicy.implement(G, { isAuthor: Option.isSome })

type Writes = {
  insert: (table: unknown) => { values: (values: object) => PromiseLike<unknown> }
  update: (table: unknown) => {
    set: (values: object) => { where: (where: unknown) => PromiseLike<unknown> }
  }
}
const write = (run: (database: Writes) => PromiseLike<unknown>) =>
  Effect.gen(function* () {
    const database = (yield* DrizzleDatabase) as unknown as Writes
    yield* Effect.promise(async () => run(database))
  })

const world = () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`${sqliteSchema}
    create table meetings (id text primary key, title text not null, seats text not null, budget text not null, starts text not null, ends integer not null);`)
  const Db = bind({ Meeting }, { Meeting: { table: meetings } })
  const stored = Schema.encodeSync(MeetingInput)
  const cms = CmsServer.make({
    tables: sqliteTables(),
    content: [
      {
        type: Meetings,
        entity: Meeting,
        binding: Db.Meeting,
        create: RemoteServer.mutation<
          Principal,
          DrizzleDatabase,
          string,
          typeof MeetingInput.Type,
          { id: string }
        >(Meetings.publish.create, ({ input }) =>
          write(database =>
            database.insert(meetings).values({ id: 'made1', ...stored(input) }),
          ).pipe(Effect.as({ output: { id: 'made1' } })),
        ),
        update: RemoteServer.mutation<
          Principal,
          DrizzleDatabase,
          string,
          typeof MeetingInput.Type & { id: string },
          {}
        >(Meetings.publish.update, ({ input: { id, ...input } }) =>
          write(database =>
            database.update(meetings).set(stored(input)).where(eq(meetings.id, id)),
          ).pipe(Effect.as({ output: {} })),
        ),
      },
    ],
    transaction: Transaction.statements,
    policy: Policy,
    authors: [G.isAuthor],
  })
  const handlers = RemoteServer.handlers(
    RemoteServer.make({
      entities: [...cms.sources],
      queries: [...cms.queries],
      mutations: [...cms.mutations],
    }),
    Option.some({ name: 'ada' }),
  )
  const served = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
    effect.pipe(Effect.provide(databaseLayer(drizzle({ client: sqlite }))))
  const Client = Layer.succeed(RemoteClient, {
    read: batch => served(handlers.FoldkitRemoteRead(batch)),
    query: request => served(handlers.FoldkitRemoteQuery(request)),
    mutate: request => served(handlers.FoldkitRemoteMutate(request)),
    live: () => Stream.empty,
  })

  const author = (editor = editors.same) => {
    const Placed = editor.at({ data: Data, model: App.model.editor })
    const Page = Bundle.parent({ Model, Message }).withServices<RemoteClient>()
    const At = Page.at(Slot, { onOut: Placed.onOut })
    const update = Placed.after(
      Page.assemble(At).update((model: Model, message: Message) =>
        message._tag === 'Opened'
          ? At.helpers.open(message.entry)(model)
          : message._tag === 'Created'
            ? At.helpers.create(message.entry)(model)
            : Remote.reduces(message)
              ? { model: Data.reduce(model, message) }
              : { model },
      ),
    )
    let model: Model = { remote: Remote.initial, editor: editor.bundle.init().model }
    const send = async (message: Message): Promise<void> => {
      const next = update(model, message)
      model = next.model
      for (const { effect } of next.commands ?? [])
        await send(await Effect.runPromise(effect.pipe(Effect.provide(Client))))
    }
    const own = (message: typeof MeetingForm.Message.Type | typeof editor.Message.Type) =>
      send(Message.GotEditorMessage({ message }))
    return {
      create: () => send(Message.Created({ entry: 'e1' })),
      open: async () => {
        await send(Message.Opened({ entry: 'e1' }))
        for (let round = 0; round < 3; round++) {
          for (const active of Object.values(Placed.actives)) {
            const projection = active.projectionOf(model)
            if (Option.isSome(projection))
              model = await Effect.runPromise(
                Data.prefetch(model, projection.value).pipe(Effect.provide(Client)),
              )
          }
          await send(Message.Nudged())
        }
      },
      type: (key: keyof typeof MeetingInput.Type, value: string) =>
        own(MeetingForm.Message.Changed({ key, value })),
      publish: () => own(editor.Message.PublishAsked()),
      held: () => MeetingForm.partial(model.editor.form),
      status: () => Placed.status(model),
      resumed: () => Option.getOrUndefined(Placed.resumed(model)),
      error: () => Option.getOrUndefined(Option.map(Placed.error(model), ({ message }) => message)),
    }
  }
  return {
    author,
    sqlite,
    rows: (statement: string) => sqlite.prepare(statement).all(),
  }
}

const starts = '2026-01-02T03:04:05.678Z'
const ends = '2026-01-02T05:00:00.000Z'
const board = {
  title: 'Board',
  seats: 12,
  budget: 2n ** 60n,
  starts: new Date(starts),
  ends: new Date(ends),
}
const kept = { title: 'Board', seats: '12', budget: String(2n ** 60n), starts, ends }
const row = { id: 'made1', ...kept, ends: Date.parse(ends) }

/** A meeting typed in and saved, as each test begins. */
const saved = async () => {
  const made = world()
  const ada = made.author()
  await ada.create()
  await ada.type('title', kept.title)
  await ada.type('seats', kept.seats)
  await ada.type('budget', kept.budget)
  await ada.type('starts', kept.starts)
  await ada.type('ends', kept.ends)
  expect([ada.status(), ada.error()]).toEqual(['Saved', undefined])
  return { ...made, ada }
}

it('is saved as its columns hold it, and published', async () => {
  const { ada, rows } = await saved()
  expect(JSON.parse(String(rows('select "values" from cms_drafts')[0]?.['values']))).toEqual(kept)
  await ada.publish()
  expect([ada.status(), ada.error()]).toEqual(['Published', undefined])
  expect(rows('select * from meetings')).toEqual([row])
})

it.each([
  ['its form', editors.same, 'Model'],
  ['a later form, from its values', editors.moved, 'Values'],
])('is read back by %s, edited and published', async (_name, editor, resumed) => {
  const { author, rows } = await saved()
  const later = author(editor)
  await later.open()
  expect(later.resumed()).toBe(resumed)
  expect(later.held()).toEqual(board)
  await later.type('seats', '13')
  await later.publish()
  expect([later.status(), later.error()]).toEqual(['Published', undefined])
  expect(rows('select * from meetings')).toEqual([{ ...row, seats: '13' }])
})

/** What a draft held before each key was written by its field: a number, and a date as text. */
const older = JSON.stringify({ title: 'Board', seats: 12, budget: kept.budget, starts, ends })

it('one saved before its keys were written so is read, and saved over as it is now', async () => {
  const { author, rows, sqlite } = await saved()
  sqlite.prepare('update cms_drafts set "values" = ?').run(older)
  const later = author(editors.moved)
  await later.open()
  expect(later.held()).toEqual(board)
  await later.type('title', 'Board, moved')
  await later.publish()
  expect([later.status(), later.error()]).toEqual(['Published', undefined])
  expect(rows('select title, seats from meetings')).toEqual([
    { title: 'Board, moved', seats: '12' },
  ])
})

it('one saved before, and published with no save between, is refused by its key', async () => {
  const { ada, rows, sqlite } = await saved()
  sqlite.prepare('update cms_drafts set "values" = ?').run(older)
  await ada.publish()
  expect(ada.error()).toBe('This draft is not ready to publish: check seats')
  expect(rows('select * from meetings')).toEqual([])
})
