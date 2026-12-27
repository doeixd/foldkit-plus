// @vitest-environment jsdom
/**
 * A refused edit leaves the Model and is told why in one transition, whatever
 * reaches `update` first. The runtime is replaced by the test, which is then
 * the one that says in which order the mount's Messages arrive.
 */
import { Effect, Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import type * as Update from 'foldkit/update'
import { MessageSet, Projection, Surface } from 'foldkit-surface'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  documentId,
  forApplication,
  mount,
  replicaId,
  StorageError,
  type Replica,
} from '../src/index.js'
import { memoryStorage } from './memoryStorage.js'

type Sent = { readonly _tag: string }
type Ran = { readonly name: string; readonly effect: Effect.Effect<Sent> }
interface Program {
  readonly init: () => { readonly model: Model }
  readonly update: (model: Model, message: Sent) => { model: Model; commands?: ReadonlyArray<Ran> }
  readonly subscriptions: {
    readonly refresh: { readonly dependenciesToStream: (none: object) => Stream.Stream<Sent> }
  }
}

const runtime = vi.hoisted(() => ({ program: undefined as unknown }))
vi.mock('foldkit/runtime', async load => ({
  ...(await load<typeof import('foldkit/runtime')>()),
  makeApplication: (config: unknown) => config,
  embed: (program: unknown) => {
    runtime.program = program
    return { ports: { message: { send: () => undefined } }, dispose: () => undefined }
  },
}))

const Todo = Schema.Struct({ id: Schema.String, title: Schema.String })
const ModelSchema = Schema.Struct({
  todos: Schema.Array(Todo),
  selected: Schema.String,
  lastError: Schema.String,
})
type Model = typeof ModelSchema.Type
const Message = defineMessageUnion({
  CreatedTodo: { id: Schema.String, title: Schema.String },
  // Its update returns a Command, so no replica can replay it.
  ImportedTodo: { id: Schema.String, title: Schema.String },
  Selected: { id: Schema.String },
})
type Message = typeof Message.Type
const added = (model: Model, id: string, title: string): Model => ({
  ...model,
  todos: [...model.todos, { id, title }],
})
const App = Surface.application({
  Model: ModelSchema,
  Message,
  initial: { todos: [], selected: '', lastError: '' },
  update: (model: Model, message: Message): Update.Return<Model, Message> =>
    Message.match<Update.Return<Model, Message>>(message, {
      CreatedTodo: ({ id, title }) => ({ model: added(model, id, title) }),
      ImportedTodo: ({ id, title }) => ({
        model: added(model, id, title),
        commands: [{ name: 'select', effect: Effect.succeed(Message.Selected({ id })) }],
      }),
      Selected: ({ id }) => ({ model: { ...model, selected: id } }),
    }),
})
const TodoSync = forApplication(App).make({
  documentId: documentId('order'),
  shared: Projection.pick(App.model.todos),
  durable: MessageSet.make(App, [Message.CreatedTodo, Message.ImportedTodo]),
})

let close: (() => Promise<void>) | undefined
afterEach(async () => close?.())

/** A mount over a replica that saves once and then fails, with what the application is told. */
const open = async (failing: (save: number) => boolean) => {
  const base = memoryStorage()
  let saves = 0
  const replica: Replica<Message, { readonly todos: ReadonlyArray<typeof Todo.Type> }> =
    await Effect.runPromise(
      TodoSync.openReplica(
        {
          ...base,
          save: (state, revision) =>
            revision !== null && failing(++saves)
              ? Effect.fail(new StorageError({ message: 'disk full' }))
              : base.save(state, revision),
        },
        { replicaId: replicaId('a') },
      ),
    )
  const seen: Array<readonly [string, string, string]> = []
  const ids = (model: Model) => model.todos.map(todo => todo.id).join()
  const container = document.createElement('div')
  container.id = 'order'
  const mounted = mount(App, TodoSync, {
    replica,
    container,
    view: () => ({ title: '', body: null }),
    onPersistenceFailure: (model, error) => ({ ...model, lastError: error._tag }),
    onReinstall: (next, previous) => {
      seen.push([ids(previous), ids(next), next.lastError])
      return { model: next }
    },
  })
  const program = runtime.program as Program
  let model = program.init().model
  /** Delivers a Message, and gives the persist it asks for. */
  const send = (message: Sent) => {
    const result = program.update(model, message)
    model = result.model
    return result.commands?.find(command => command.name !== 'select')?.effect
  }
  // The status a mount starts with, delivered when the test says.
  const status = async () => {
    const stream = program.subscriptions.refresh.dependenciesToStream({})
    send(
      await Effect.runPromise(
        Effect.map(Stream.runCollect(Stream.take(stream, 1)), all => all[0]!),
      ),
    )
  }
  close = async () => {
    await mounted.dispose()
    await Effect.runPromise(replica.close)
  }
  return { send, status, seen, shown: () => [ids(model), model.lastError] }
}

const create = (id: string) => Message.CreatedTodo({ id, title: id })

describe('a persist that failed, its report still on the way', () => {
  it('keeps the edit shown until the report, though a status reinstalls first', async () => {
    const app = await open(() => true)
    const persist = app.send(create('a'))!
    const report = await Effect.runPromise(persist)
    await app.status()
    expect(app.shown()).toEqual(['a', ''])
    app.send(report)
    expect(app.seen.at(-1)).toEqual(['a', '', 'StorageError'])
    expect(app.shown()).toEqual(['', 'StorageError'])
  })

  it('takes back one edit at a time, each with its own report', async () => {
    const app = await open(() => true)
    const first = app.send(create('a'))!
    const second = app.send(create('b'))!
    const reportA = await Effect.runPromise(first)
    const reportB = await Effect.runPromise(second)
    app.send(reportA)
    expect(app.shown()).toEqual(['b', 'StorageError'])
    app.send(reportB)
    expect(app.shown()).toEqual(['', 'StorageError'])
  })

  it('holds the page only for an edit that may yet be stored', async () => {
    const app = await open(() => true)
    const held = () => {
      const leaving = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(leaving)
      return leaving.defaultPrevented
    }
    const first = app.send(create('a'))!
    expect(held()).toBe(true)
    await Effect.runPromise(first)
    expect(held()).toBe(false)
    const second = app.send(create('b'))!
    expect(held()).toBe(true)
    await Effect.runPromise(second)
    expect(held()).toBe(false)
  })

  it('keeps a failed edit shown when a later one is stored', async () => {
    const app = await open(save => save === 1)
    const first = app.send(create('a'))!
    const second = app.send(create('b'))!
    const reportA = await Effect.runPromise(first)
    const stored = await Effect.runPromise(second)
    app.send(stored)
    await app.status()
    expect(app.shown()).toEqual(['b,a', ''])
    app.send(reportA)
    expect(app.shown()).toEqual(['b', 'StorageError'])
  })

  it('keeps an edit no replica can replay shown until it is reported', async () => {
    const app = await open(() => false)
    const persist = app.send(Message.ImportedTodo({ id: 'a', title: 'a' }))!
    await app.status()
    expect(app.shown()).toEqual(['a', ''])
    app.send(await Effect.runPromise(persist))
    expect(app.seen.at(-1)).toEqual(['a', '', 'ReplayError'])
  })
})
