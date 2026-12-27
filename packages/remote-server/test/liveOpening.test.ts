/**
 * What the row a live stream opens with does to a page that knows something newer: a row
 * it made or edited itself, whose write is on its way or was just answered. The server
 * and the page are real; a test says in which order the stream's events and the write's
 * answer reach the page.
 */
import { Effect, Option, Schema, Stream, type Scope } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Mutation, Remote, type RemoteMessage } from 'foldkit-remote'
import { live } from 'foldkit-remote/live'
import { Entity } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'

const Task = Entity.define(
  'Task',
  Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean }),
)
const Input = { id: Schema.String, title: Schema.String }
const Add = Mutation.make('Add', { Input, Output: {} })
const Rename = Mutation.make('Rename', { Input, Output: {} })

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Task],
  queries: [],
  mutations: [Add, Rename],
})
const TaskRow = Entity.select(Task, { title: true, done: true })
const row = (id: string) => live(Data, TaskRow, id)
/** What the page shows of a task. */
const shown = (model: Model, id: string) => {
  const read = row(id).read(model)
  return 'value' in read ? read.value.title : read._tag
}
const reduced = (model: Model, messages: ReadonlyArray<RemoteMessage>) =>
  messages.reduce(Data.reduce, model)
const initial: Model = { remote: Remote.initial }

const settle = Effect.gen(function* () {
  for (let i = 0; i < 20; i++) yield* Effect.yieldNow
})

/** A server with one task, its hub, and what a page of it does. */
const serving = Effect.gen(function* () {
  const { server, write, remove } = RemoteServer.memory<string>({
    domain: Data,
    rows: { Task: [{ id: 't1', title: 'Old', done: false }] },
    mutations: store => [
      RemoteServer.mutation(Add, ({ input: { id, title } }) =>
        Effect.sync(() => {
          store.write('Task', id, { id, title, done: false })
          return { output: {}, entities: [{ entity: 'Task', id, values: { title, done: false } }] }
        }),
      ),
      RemoteServer.mutation(Rename, ({ input: { id, title } }) =>
        Effect.sync(() => {
          store.write('Task', id, { title })
          return { output: {}, entities: [{ entity: 'Task', id, values: { title } }] }
        }),
      ),
    ],
  })
  const hub = yield* RemoteServer.liveHub([...server.entities.values()])
  const client = Remote.clientLayer(RemoteServer.handlers(server, 'ada', { live: hub }))
  return {
    hub,
    write,
    remove,
    client,
    load: (model: Model, id: string) => Effect.provide(Data.prefetch(model, row(id)), client),
    /** Opens the stream a page holding `model` would over a task: what it has sent so far. */
    open: (model: Model, id: string) =>
      Effect.gen(function* () {
        const sent: Array<RemoteMessage> = []
        const entry = Data.subscriptions({ row: Data.active('Row', () => Option.some(row(id))) })[
          'row.live'
        ]
        yield* entry.dependenciesToStream(entry.modelToDependencies(model)).pipe(
          Stream.runForEach(message => Effect.sync(() => void sent.push(message))),
          Effect.provide(client),
          Effect.forkScoped,
        )
        yield* settle
        return sent
      }),
  }
})
type Serving = Effect.Success<typeof serving>
const run = <A, E>(test: (page: Serving) => Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(Effect.flatMap(serving, test)))

const add = (model: Model) =>
  Data.mutate(
    model,
    Add,
    { id: 'new', title: 'Mine' },
    { optimistic: [Remote.patch(Task, 'new', { title: 'Mine', done: false })] },
  )
const rename = (model: Model) =>
  Data.mutate(
    model,
    Rename,
    { id: 't1', title: 'Mine' },
    { optimistic: [Remote.patch(Task, 't1', { title: 'Mine' })] },
  )

describe('a task the page made itself', () => {
  it('stays while its insert is on its way, though the stream opens without it', () =>
    run(page =>
      Effect.gen(function* () {
        const started = add(initial)
        const sent = yield* page.open(started.model, 'new')
        expect(sent).toMatchObject([{ event: { _tag: 'EntityDeleted' } }])
        const during = reduced(started.model, sent)
        expect(shown(during, 'new')).toBe('Mine')
        const answer = yield* Effect.provide(started.command.effect, page.client)
        expect(shown(reduced(during, [answer]), 'new')).toBe('Mine')
        yield* settle
        expect(shown(reduced(during, [answer, ...sent.slice(1)]), 'new')).toBe('Mine')
        expect(shown(reduced(during, [...sent.slice(1), answer]), 'new')).toBe('Mine')
      }),
    ))

  it('stays when the stream opened before the insert, and says so after its answer', () =>
    run(page =>
      Effect.gen(function* () {
        const started = add(initial)
        const sent = yield* page.open(started.model, 'new')
        const answer = yield* Effect.provide(started.command.effect, page.client)
        yield* settle
        const late = reduced(started.model, [answer, ...sent.slice(0, 1)])
        expect(shown(late, 'new')).toBe('Mine')
        // Older than the answer or newer, only a read can say: it is asked.
        expect(Data.plan(late, row('new'))).toMatchObject([{ id: 'new' }])
        expect(shown(reduced(late, sent.slice(1)), 'new')).toBe('Mine')
        expect(shown(yield* page.load(late, 'new'), 'new')).toBe('Mine')
        // Deleted since by another, the read says so.
        page.remove('Task', 'new')
        expect(shown(yield* page.load(late, 'new'), 'new')).toBe('NotFound')
      }),
    ))
})

describe('a task the page edited', () => {
  it('shows the edit while it is on its way, over the older row the stream opens with', () =>
    run(page =>
      Effect.gen(function* () {
        const started = rename(yield* page.load(initial, 't1'))
        const sent = yield* page.open(started.model, 't1')
        expect(sent).toMatchObject([{ event: { values: { title: 'Old', done: false } } }])
        const during = reduced(started.model, sent)
        expect(shown(during, 't1')).toBe('Mine')
        const answer = yield* Effect.provide(started.command.effect, page.client)
        yield* settle
        expect(shown(reduced(during, [answer, ...sent.slice(1)]), 't1')).toBe('Mine')
      }),
    ))

  it('does not go back to the older row where its answer came first', () =>
    run(page =>
      Effect.gen(function* () {
        const started = rename(yield* page.load(initial, 't1'))
        const sent = yield* page.open(started.model, 't1')
        const answer = yield* Effect.provide(started.command.effect, page.client)
        yield* settle
        const late = reduced(started.model, [answer, ...sent.slice(0, 1)])
        expect(shown(late, 't1')).toBe('Mine')
        expect(shown(yield* page.load(late, 't1'), 't1')).toBe('Mine')
        expect(shown(reduced(late, sent.slice(1)), 't1')).toBe('Mine')
      }),
    ))
})

it('a task another wrote between the page’s read and its stream ends as it was written', () =>
  run(page =>
    Effect.gen(function* () {
      const loaded = yield* page.load(initial, 't1')
      page.write('Task', 't1', { title: 'Theirs' })
      yield* page.hub.changed({ entity: 'Task', id: 't1' }, ['title'])
      expect(shown(loaded, 't1')).toBe('Old')
      const sent = yield* page.open(loaded, 't1')
      expect(shown(reduced(loaded, sent), 't1')).toBe('Theirs')
    }),
  ))

it('a task read again after its stream opened ends as the stream last says', () =>
  run(page =>
    Effect.gen(function* () {
      const loaded = yield* page.load(initial, 't1')
      const sent = yield* page.open(loaded, 't1')
      page.write('Task', 't1', { title: 'Theirs' })
      const again = yield* page.load(Data.refresh(loaded, row('t1')), 't1')
      yield* page.hub.changed({ entity: 'Task', id: 't1' }, ['title'])
      yield* settle
      expect(shown(reduced(again, sent), 't1')).toBe('Theirs')
    }),
  ))
