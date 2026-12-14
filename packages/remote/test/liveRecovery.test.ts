/**
 * A live stream that breaks, by an error or by an event ahead of its cursor,
 * restarts on its own: after a backoff it resubscribes from its cursor and
 * refetches what it covers, since no server replays what a stream missed.
 */
import { Duration, Effect, Fiber, Layer, Match, Option, Schema, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  Entity,
  Remote,
  RemoteClient,
  RemoteLiveError,
  RemoteLiveRefused,
  Selection,
  type LiveEvent,
  type RemoteMessage,
} from '../src/index.js'
import { live, liveStatus } from '../src/live.js'

const Project = Entity.make('Project', Schema.Struct({ id: Schema.String, name: Schema.String }))
const summary = Selection.make(Project, { id: true, name: true })

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Project] })

const Watched = Data.active('Watched', () => Option.some(live(Data, summary, 'p1')))
const Fetched = Data.active('Fetched', () => Option.some(Data.get(summary, 'p1')))
const entries = Data.subscriptions({ watched: Watched }, { retryBase: 0 })
const read = entries['watched.read']
const watching = entries['watched.live']
const same = Schema.toEquivalence(watching.dependenciesSchema)

const initial: Model = { remote: Remote.initial }

const patched = (name: string, cursor: number): LiveEvent => ({
  _tag: 'EntityPatched',
  ref: { entity: 'Project', id: 'p1' },
  values: { name },
  changed: ['name'],
  cursor,
})

/** A server holding one project, whose live calls answer from `streams` in turn. */
const serverWith = (
  streams: ReadonlyArray<Stream.Stream<LiveEvent, RemoteLiveError | RemoteLiveRefused>>,
) => {
  const server = { name: 'Apollo', asked: [] as Array<number> }
  const layer = Layer.succeed(RemoteClient, {
    read: batch =>
      Effect.succeed({
        settled: [],
        entities: batch.requests.map(request => ({
          entity: request.entity,
          id: request.id,
          values: { id: request.id, name: server.name },
        })),
      }),
    query: () => Effect.die('unused'),
    mutate: () => Effect.die('unused'),
    live: ({ after }) => {
      server.asked.push(after)
      return streams[server.asked.length - 1] ?? Stream.never
    },
  })
  return { server, layer }
}

/** One run of an entry for the Model's dependencies, every Message it emits reduced in. */
const step = async <D>(
  layer: Layer.Layer<RemoteClient>,
  entry: {
    readonly modelToDependencies: (model: Model) => D
    readonly dependenciesToStream: (
      dependencies: D,
      readDependencies: () => D,
    ) => Stream.Stream<RemoteMessage, never, RemoteClient>
  },
  model: Model,
): Promise<Model> => {
  const dependencies = entry.modelToDependencies(model)
  const messages = await Effect.runPromise(
    Stream.runCollect(entry.dependenciesToStream(dependencies, () => dependencies)).pipe(
      Effect.provide(layer),
    ),
  )
  return [...messages].reduce(Data.reduce, model)
}

const shown = (model: Model) => {
  const value = Data.get(summary, 'p1').read(model)
  return value._tag === 'Ready' || value._tag === 'Refreshing' ? value.value.name : value._tag
}

/** A live entry's stream key, as Remote derives it from the requirements. */
const keyOf = (
  requirements: ReadonlyArray<{ entity: string; id: string; fields: ReadonlyArray<string> }>,
) =>
  requirements
    .map(
      requirement =>
        `${requirement.entity}:${requirement.id}:${[...requirement.fields].sort().join(',')}`,
    )
    .sort()
    .join('|')

describe('a live stream that breaks', () => {
  it('reconnects, resuming from its cursor, and shows a write made while it was down', async () => {
    const { server, layer } = serverWith([
      Stream.make(patched('Apollo II', 1)).pipe(
        Stream.concat(Stream.fail(new RemoteLiveError({ message: 'dropped' }))),
      ),
      Stream.empty,
    ])
    const loaded = await step(layer, read, initial)
    const dropped = await step(layer, watching, loaded)
    expect(shown(dropped)).toBe('Apollo II')
    expect(liveStatus(Data, dropped, Watched)).toEqual({
      _tag: 'Reconnecting',
      attempt: 1,
      error: Option.some({ _tag: 'RemoteLiveError', message: 'dropped' }),
    })
    // The break is what restarts the entry.
    expect(same(watching.modelToDependencies(loaded), watching.modelToDependencies(dropped))).toBe(
      false,
    )

    server.name = 'Gemini'
    const reconnected = await step(layer, watching, dropped)
    expect(server.asked).toEqual([0, 1])
    expect(liveStatus(Data, reconnected, Watched)).toEqual({ _tag: 'Live' })
    expect(Data.get(summary, 'p1').read(reconnected)._tag).toBe('Refreshing')
    expect(shown(await step(layer, read, reconnected))).toBe('Gemini')
  })

  it('breaks again when the resubscribe itself fails, so it keeps retrying', async () => {
    const down = Stream.fail(new RemoteLiveError({ message: 'still down' }))
    const { server, layer } = serverWith([down, down])
    const once = await step(layer, watching, initial)
    const twice = await step(layer, watching, once)
    expect(server.asked).toEqual([0, 0])
    expect(liveStatus(Data, twice, Watched)).toMatchObject({ _tag: 'Reconnecting', attempt: 2 })
    expect(same(watching.modelToDependencies(once), watching.modelToDependencies(twice))).toBe(
      false,
    )
  })

  it('restarts once for a gap, however many events the dying stream still delivers', () => {
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const receive = (model: Model, cursor: number) =>
      Data.reduce(model, {
        _tag: 'LiveReceived',
        stream,
        event: patched(`at ${cursor}`, cursor),
        now: 0,
      })
    const broken = [1, 3, 5, 2].reduce(receive, initial)
    expect(broken.remote.streams[stream]).toEqual({
      restarts: 1,
      failures: 1,
      error: Option.none(),
      refused: Option.none(),
    })
    expect(liveStatus(Data, broken, Watched)).toEqual({
      _tag: 'Reconnecting',
      attempt: 1,
      error: Option.none(),
    })
  })

  it('backs off from the start again once an event applies, without restarting for it', () => {
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const fail = (model: Model) =>
      Data.reduce(
        Data.reduce(model, {
          _tag: 'ReadFailed',
          requests: [],
          error: { _tag: 'RemoteLiveError', message: 'dropped' },
          stream,
        }),
        { _tag: 'GapCleared', stream },
      )
    const twice = fail(fail(initial))
    expect(twice.remote.streams[stream]).toMatchObject({ restarts: 2, failures: 2 })
    const working = Data.reduce(twice, {
      _tag: 'LiveReceived',
      stream,
      event: patched('Apollo', 1),
      now: 0,
    })
    expect(working.remote.streams[stream]).toEqual({
      restarts: 2,
      failures: 0,
      error: Option.none(),
      refused: Option.none(),
    })
    expect(same(watching.modelToDependencies(twice), watching.modelToDependencies(working))).toBe(
      true,
    )
    expect(fail(working).remote.streams[stream]).toMatchObject({ restarts: 3, failures: 1 })
    // A list's event works the same as a row's.
    const listed = Data.reduce(twice, {
      _tag: 'LiveReceived',
      stream,
      event: {
        _tag: 'ConnectionInvalidate',
        connection: 'Projects',
        cursor: 1,
      },
      now: 0,
    })
    expect(listed.remote.streams[stream]).toMatchObject({ restarts: 2, failures: 0 })
  })

  it('waits longer for each break in a row, up to the longest delay', async () => {
    const slow = Data.subscriptions(
      { watched: Watched },
      { retryBase: '100 millis', maxRetryDelay: '1 second' },
    )['watched.live']
    const base = watching.modelToDependencies(initial)
    const subscribedBy = (failures: number, wait: Duration.Input, entry = slow) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { server, layer } = serverWith([])
          const dependencies = { ...base, restarts: failures, failures }
          const fiber = yield* Stream.runDrain(entry.dependenciesToStream(dependencies)).pipe(
            Effect.provide(layer),
            Effect.forkChild,
          )
          for (let i = 0; i < 100; i++) yield* Effect.yieldNow
          yield* TestClock.adjust(wait)
          for (let i = 0; i < 100; i++) yield* Effect.yieldNow
          yield* Fiber.interrupt(fiber)
          return server.asked.length > 0
        }).pipe(Effect.provide(TestClock.layer())),
      )
    // The one-second cap applies before the same ±20% jitter.
    expect(await subscribedBy(1, '79 millis')).toBe(false)
    expect(await subscribedBy(1, '121 millis')).toBe(true)
    expect(await subscribedBy(2, '159 millis')).toBe(false)
    expect(await subscribedBy(2, '241 millis')).toBe(true)
    expect(await subscribedBy(3, '319 millis')).toBe(false)
    expect(await subscribedBy(3, '481 millis')).toBe(true)
    expect(await subscribedBy(30, '799 millis')).toBe(false)
    expect(await subscribedBy(30, '1201 millis')).toBe(true)

    // Even without a time cap, a live restart doubles at most 30 times.
    const unbounded = Data.subscriptions(
      { watched: Watched },
      { retryBase: 1, maxRetryDelay: Duration.infinity },
    )['watched.live']
    expect(await subscribedBy(40, 2 ** 30 * 1.21, unbounded)).toBe(true)
  })

  it('is Idle for an entry that reads nothing live, and Live before anything broke', () => {
    expect(liveStatus(Data, initial, Fetched)).toEqual({ _tag: 'Idle' })
    // As the README shows it in a view.
    const label = (model: Model) =>
      Match.value(liveStatus(Data, model, Watched)).pipe(
        Match.tagsExhaustive({
          Idle: () => 'not live',
          Live: () => 'live',
          Reconnecting: ({ attempt }) => `reconnecting (attempt ${attempt})`,
          Refused: ({ error }) => `not live: ${error.message}`,
        }),
      )
    expect(label(initial)).toBe('live')
  })

  it('starts over for another principal', () => {
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const broken = Data.reduce(initial, {
      _tag: 'ReadFailed',
      requests: [],
      error: { _tag: 'RemoteLiveError', message: 'dropped' },
      stream,
    })
    const forgotten = Data.forget(broken)
    expect(forgotten.remote.streams).toEqual({})
    expect(liveStatus(Data, forgotten, Watched)).toEqual({ _tag: 'Live' })
  })
})

describe('a live stream the server refuses', () => {
  const refusal = { _tag: 'RemoteLiveRefused', message: 'Too many "Project" ids' } as const

  it('reads Refused, records the refusal once, and does not reconnect', async () => {
    const { server, layer } = serverWith([Stream.fail(new RemoteLiveRefused(refusal))])
    const refused = await step(layer, watching, initial)
    expect(server.asked).toEqual([0])
    expect(liveStatus(Data, refused, Watched)).toEqual({ _tag: 'Refused', error: refusal })
    // Nothing the live entry depends on moved, so it does not subscribe again.
    expect(same(watching.modelToDependencies(initial), watching.modelToDependencies(refused))).toBe(
      true,
    )
    expect(refused.remote.gaps.size).toBe(0)
    expect(refused.remote.diagnostics).toMatchObject([
      { _tag: 'LiveRefused', level: 'warning', error: refusal },
    ])
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const again = Data.reduce(refused, {
      _tag: 'ReadFailed',
      requests: [],
      error: refusal,
      stream,
    })
    expect(again).toBe(refused)
  })

  it('reads Live again once a stream opened again for the same rows is admitted', () => {
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const refused = Data.reduce(initial, {
      _tag: 'ReadFailed',
      requests: [],
      error: refusal,
      stream,
    })
    const admitted = Data.reduce(refused, {
      _tag: 'LiveReceived',
      stream,
      event: patched('Apollo', 1),
      now: 0,
    })
    expect(liveStatus(Data, admitted, Watched)).toEqual({ _tag: 'Live' })
  })

  it('a refusal after a break ends the reconnecting', () => {
    const stream = keyOf(watching.modelToDependencies(initial).requirements)
    const fail = (model: Model, error: { readonly _tag: string; readonly message: string }) =>
      Data.reduce(model, { _tag: 'ReadFailed', requests: [], error, stream })
    const broken = fail(initial, { _tag: 'RemoteLiveError', message: 'dropped' })
    expect(liveStatus(Data, broken, Watched)._tag).toBe('Reconnecting')
    const refused = fail(broken, refusal)
    expect(liveStatus(Data, refused, Watched)).toEqual({ _tag: 'Refused', error: refusal })
    expect(refused.remote.gaps.size).toBe(0)
    expect(same(watching.modelToDependencies(broken), watching.modelToDependencies(refused))).toBe(
      true,
    )
  })
})
