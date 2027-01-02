/**
 * Live over fetch: `serveFetch` answers a live open with a
 * `text/event-stream` of `LiveChange` frames, re-read through each
 * subscriber's own principal, and unsubscribes when the client leaves. A
 * payload no stream speaks is a 400; a version the protocol refuses ends the
 * stream with an `error` frame.
 */
import { Context, Effect, Fiber, Layer, Schema, Stream, type Duration } from 'effect'
import {
  Entity,
  Mutation,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
  RemoteUnauthenticated,
  type Diagnostic,
} from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { serveFetch } from '../src/fetch.js'
import { RemoteServer } from '../src/index.js'
import { httpWithLive } from 'foldkit-remote/live'

const Item = Entity.make('Item', Schema.Struct({ id: Schema.String, name: Schema.String }))
const RenameItem = Mutation.make('RenameItem', {
  Input: { id: Schema.String, name: Schema.String },
  Output: { id: Schema.String },
})

const rows = new Map<string, Record<string, unknown>>()

const ItemSource = RemoteServer.entity<string>(Item, {
  authorize: (principal, fields) => (principal === 'admin' ? fields : []),
  read: ({ ids, fields }) =>
    Effect.succeed(
      ids.flatMap(id => {
        const row = rows.get(id)
        return row === undefined
          ? []
          : [
              {
                id,
                values: Object.fromEntries(
                  fields.flatMap(field => (Object.hasOwn(row, field) ? [[field, row[field]]] : [])),
                ),
              },
            ]
      }),
    ),
})

const fixture = (heartbeat?: Duration.Input) => {
  rows.clear()
  rows.set('a', { id: 'a', name: 'Anchor' })
  const hub = Effect.runSync(RemoteServer.liveHub([ItemSource]))
  const RenameItemSource = RemoteServer.mutation(RenameItem, ({ input }) =>
    Effect.gen(function* () {
      rows.set(input.id, { ...rows.get(input.id), name: input.name })
      yield* hub.changed({ entity: 'Item', id: input.id }, ['name'])
      return { output: { id: input.id } }
    }),
  )
  const server = RemoteServer.make({ entities: [ItemSource], mutations: [RenameItemSource] })
  const fetch = serveFetch({
    server,
    resolvePrincipal: request =>
      Effect.succeed(request.headers.get('x-admin') === 'yes' ? 'admin' : 'guest'),
    layer: () => Layer.empty,
    live: hub,
    ...(heartbeat === undefined ? {} : { liveHeartbeat: heartbeat }),
  })
  const call = (body: unknown, admin: boolean) =>
    fetch(
      new Request('http://worker.test/remote', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(admin ? { 'x-admin': 'yes' } : {}),
        },
        body: JSON.stringify(body),
      }),
      undefined,
    )
  const rename = (name: string) =>
    call(
      {
        operation: 'mutate',
        payload: {
          requestId: `live-test:${name}`,
          mutation: 'RenameItem',
          input: { id: 'a', name },
        },
      },
      true,
    )
  const openLive = (admin: boolean, after = 0) =>
    call(
      {
        operation: 'live',
        payload: {
          version: REMOTE_PROTOCOL_VERSION,
          requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
          after,
        },
      },
      admin,
    )
  return { hub, rename, openLive, call, serve: fetch }
}

const waitFor = async (done: () => Promise<boolean> | boolean): Promise<void> => {
  const start = Date.now()
  for (;;) {
    if (await done()) return
    if (Date.now() - start > 2000) throw new Error('timed out waiting for the stream')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

/**
 * Every SSE frame of a body, in order, heartbeat comments left out: a `: ping`
 * says the stream lives, never what changed.
 */
async function* framesOf(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const next = await reader.read()
    if (next.done) return
    buffer += decoder.decode(next.value, { stream: true })
    for (;;) {
      const at = buffer.indexOf('\n\n')
      if (at < 0) break
      const frame = buffer.slice(0, at)
      buffer = buffer.slice(at + 2)
      if (frame.startsWith(':')) continue
      yield frame
    }
  }
}

/** Reads the next frame that is not a heartbeat comment, once `skipped` are past. */
const readFrame = async (reader: ReadableStreamDefaultReader<Uint8Array>, skipped = 0) => {
  let past = 0
  for await (const frame of framesOf(reader)) if ((past += 1) > skipped) return frame
  throw new Error('the stream ended before a frame arrived')
}

/** The frame a stream over Item `a` opens with: the row as it is there to its reader. */
const opening = `data: ${JSON.stringify({
  _tag: 'EntityPatched',
  cursor: 1,
  entity: 'Item',
  id: 'a',
  values: { name: 'Anchor' },
  changed: ['name'],
})}`

/** Reads the next frame whatever it is, heartbeat comment included. */
const readRawFrame = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const next = await reader.read()
    if (next.done) throw new Error('the stream ended before a frame arrived')
    buffer += decoder.decode(next.value, { stream: true })
    const at = buffer.indexOf('\n\n')
    if (at < 0) continue
    return buffer.slice(0, at)
  }
}

/** Reads every frame until the stream ends, heartbeat comments left out. */
const readAllFrames = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
  const frames: string[] = []
  for await (const frame of framesOf(reader)) frames.push(frame)
  return frames
}

describe('serveFetch live', () => {
  it('streams changed fields as SSE frames and unsubscribes on disconnect', async () => {
    const { hub, rename, openLive } = fixture()
    const response = await openLive(true)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 1))
    expect((await rename('Anchor II')).status).toBe(200)
    const reader = response.body!.getReader()
    // The stream opens with the row; the change comes after it.
    const frame = await readFrame(reader, 1)
    expect(frame.startsWith('data: ')).toBe(true)
    expect(JSON.parse(frame.slice('data: '.length))).toEqual({
      _tag: 'EntityPatched',
      cursor: 2,
      entity: 'Item',
      id: 'a',
      values: { name: 'Anchor II' },
      changed: ['name'],
    })
    await reader.cancel()
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 0))
  })

  it('re-reads under each subscriber principal: a guest sees nothing of a withheld field', async () => {
    const { hub, rename, openLive } = fixture()
    const adminResponse = await openLive(true)
    const guestResponse = await openLive(false)
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 2))
    await rename('Anchor III')
    const adminFrame = await readFrame(adminResponse.body!.getReader(), 1)
    expect(JSON.parse(adminFrame.slice('data: '.length)).values).toEqual({ name: 'Anchor III' })
    // The hub already fanned the change out: had the guest been owed a frame,
    // it would be queued by now, so a short wait settles the negative.
    const guestReader = guestResponse.body!.getReader()
    const guestFrame = await Promise.race([
      readFrame(guestReader).then(frame => frame),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 100)),
    ])
    expect(guestFrame).toBeNull()
    await guestReader.cancel()
  })

  it('ends the stream with no frames when no source serves the entity', async () => {
    rows.clear()
    const server = RemoteServer.make({ entities: [ItemSource] })
    const served = serveFetch({
      server,
      resolvePrincipal: () => Effect.succeed('admin'),
      layer: () => Layer.empty,
    })
    const response = await served(
      new Request('http://worker.test/remote', {
        method: 'POST',
        body: JSON.stringify({
          operation: 'live',
          payload: {
            version: REMOTE_PROTOCOL_VERSION,
            requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
            after: 0,
          },
        }),
      }),
      undefined,
    )
    expect(response.status).toBe(200)
    // A stream that serves nothing ends; only heartbeats, if any, moved.
    expect(await readAllFrames(response.body!.getReader())).toEqual([])
  })

  it('refuses a live payload no stream speaks with a 400', async () => {
    const { call } = fixture()
    const response = await call({ operation: 'live', payload: { bogus: true } }, true)
    expect(response.status).toBe(400)
    expect(await response.json()).toHaveProperty('error')
  })

  it('ends a version the protocol refuses with an error frame', async () => {
    const { call } = fixture()
    const response = await call(
      { operation: 'live', payload: { version: -1, requirements: [], after: 0 } },
      true,
    )
    expect(response.status).toBe(200)
    const frames = await readAllFrames(response.body!.getReader())
    // The heartbeat that opens the stream comes first; the error ends it.
    expect(frames).toHaveLength(1)
    expect(frames[0]!.startsWith('event: error\ndata: ')).toBe(true)
    expect(JSON.parse(frames[0]!.slice('event: error\ndata: '.length).trim()).message).toMatch(
      /protocol version/,
    )
  })

  it('is read end to end by Remote.httpWithLive through Remote.clientLayer', async () => {
    const { hub, rename, serve } = fixture()
    const viaServe = (input: string | URL | Request, init?: RequestInit) =>
      serve(new Request(input, init), undefined)
    const client = httpWithLive('http://worker.test/remote', {
      fetch: viaServe,
      headers: () => ({ 'x-admin': 'yes' }),
    })
    const run = <A, E>(effect: Effect.Effect<A, E, RemoteClient>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Remote.clientLayer(client))))
    const read = await run(
      Effect.gen(function* () {
        const remote = yield* RemoteClient
        return yield* remote.read({
          version: REMOTE_PROTOCOL_VERSION,
          requests: [{ entity: 'Item', id: 'a', fields: ['name'] }],
        })
      }),
    )
    expect(read.entities).toEqual([{ entity: 'Item', id: 'a', values: { name: 'Anchor' } }])
    const fiber = Effect.runFork(
      RemoteClient.pipe(
        Effect.flatMap(remote =>
          remote
            .live({
              requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
              queries: [],
              after: 0,
            })
            .pipe(Stream.take(2), Stream.runCollect),
        ),
        Effect.provide(Remote.clientLayer(client)),
      ),
    )
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 1))
    expect((await rename('Anchor IV')).status).toBe(200)
    expect([...(await Effect.runPromise(Fiber.join(fiber)))]).toEqual([
      {
        _tag: 'EntityPatched',
        ref: { entity: 'Item', id: 'a' },
        values: { name: 'Anchor' },
        changed: ['name'],
        cursor: 1,
      },
      {
        _tag: 'EntityPatched',
        ref: { entity: 'Item', id: 'a' },
        values: { name: 'Anchor IV' },
        changed: ['name'],
        cursor: 2,
      },
    ])
  })

  it('pings an idle stream so proxies and workers keep it', async () => {
    const { hub, openLive } = fixture('50 millis')
    // A guest may not read the name, so its stream opens with no row.
    const response = await openLive(false)
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    // Nothing changes: every frame is a heartbeat, which is the point.
    const frames: Array<string> = []
    const reading = (async () => {
      while (frames.length < 2) frames.push(await readRawFrame(reader))
    })()
    // Fails by name where no ping comes, which the read alone would wait for.
    await Promise.race([reading, waitFor(() => frames.length === 2)])
    expect(frames).toEqual([': ping', ': ping'])
    await reader.cancel()
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 0))
  })

  it('ends with the events, so a heartbeat outlives nothing it serves', async () => {
    rows.clear()
    const server = RemoteServer.make({ entities: [ItemSource] })
    const served = serveFetch({
      server,
      resolvePrincipal: () => Effect.succeed('admin'),
      layer: () => Layer.empty,
      // A heartbeat far shorter than the wait: a stream that cannot end
      // keeps pinging through this whole second.
      liveHeartbeat: '50 millis',
    })
    const response = await served(
      new Request('http://worker.test/remote', {
        method: 'POST',
        body: JSON.stringify({
          operation: 'live',
          payload: {
            version: REMOTE_PROTOCOL_VERSION,
            requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
            after: 0,
          },
        }),
      }),
      undefined,
    )
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    const frames = await Promise.race([
      readAllFrames(reader),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 1000)),
    ])
    // `null` is the deadline: the stream never ended, so the heartbeat went on.
    expect(frames).toEqual([])
  })
})

describe('serveFetch live, asking who it serves again', () => {
  /** Sessions by token: a principal, or none for one revoked. */
  const revalidating = (
    revoked: RemoteUnauthenticated = RemoteServer.unauthenticated('Session revoked'),
  ) => {
    rows.clear()
    rows.set('a', { id: 'a', name: 'Anchor' })
    const sessions = new Map<string, string>([['s1', 'admin']])
    let asked = 0
    const hub = Effect.runSync(RemoteServer.liveHub([ItemSource]))
    const served = serveFetch({
      server: RemoteServer.make({ entities: [ItemSource] }),
      resolvePrincipal: request => {
        asked += 1
        const principal = sessions.get(request.headers.get('x-session') ?? '')
        return principal === undefined ? Effect.fail(revoked) : Effect.succeed(principal)
      },
      layer: () => Layer.empty,
      live: hub,
      revalidate: { every: '20 millis', key: principal => principal },
    })
    const open = () =>
      served(
        new Request('http://worker.test/remote', {
          method: 'POST',
          headers: { 'x-session': 's1' },
          body: JSON.stringify({
            operation: 'live',
            payload: {
              version: REMOTE_PROTOCOL_VERSION,
              requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
              after: 0,
            },
          }),
        }),
        undefined,
      )
    return { sessions, hub, open, asked: () => asked }
  }

  it.each([
    [
      'ends a stream whose session was revoked as Unauthenticated',
      (sessions: Map<string, string>) => sessions.delete('s1'),
      { message: 'Session revoked', unauthenticated: { reason: 'Session revoked' } },
    ],
    [
      'ends a stream whose session now names someone else, to be opened again',
      (sessions: Map<string, string>) => sessions.set('s1', 'guest'),
      { message: 'Who is asking changed: open the stream again' },
    ],
  ])('%s', async (_, change, data) => {
    const { sessions, hub, open } = revalidating()
    const response = await open()
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 1))
    const reading = readAllFrames(response.body!.getReader())
    change(sessions)
    // It ends, or this times out: one served on would be read for good.
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 0))
    const frames = await reading
    expect(frames).toEqual([opening, `event: error\ndata: ${JSON.stringify(data)}`])
  })

  it('ends a stream revoked with no reason as Unauthenticated, with nothing of the message', async () => {
    const { sessions, hub, open } = revalidating(
      new RemoteUnauthenticated({ message: 'SECRET-CANARY: no row in sessions for 9f2c' }),
    )
    const response = await open()
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 1))
    sessions.delete('s1')
    const frames = await readAllFrames(response.body!.getReader())
    expect(frames).toEqual([
      opening,
      `event: error\ndata: ${JSON.stringify({ message: 'Unauthenticated', unauthenticated: {} })}`,
    ])
  })

  it('serves on while the session still answers as the same principal', async () => {
    const { hub, open, asked } = revalidating()
    const response = await open()
    await waitFor(() => Effect.runPromise(hub.size).then(size => size === 1))
    // The open, then three checks: each found the same principal.
    await waitFor(() => asked() >= 4)
    rows.set('a', { id: 'a', name: 'Anchor II' })
    await Effect.runPromise(hub.changed({ entity: 'Item', id: 'a' }, ['name']))
    const reader = response.body!.getReader()
    expect(JSON.parse((await readFrame(reader, 1)).slice('data: '.length))).toMatchObject({
      _tag: 'EntityPatched',
      values: { name: 'Anchor II' },
    })
    await reader.cancel()
  })
})

describe("serveFetch, the request's layer", () => {
  /** A session store that refuses once its layer is released, as a closed pool would. */
  class Sessions extends Context.Service<Sessions, { readonly who: () => Effect.Effect<string> }>()(
    'test/Sessions',
  ) {}
  const scoped = (
    log: string[],
    answer: () => Effect.Effect<string>,
    diagnostics?: (diagnostic: Diagnostic) => Effect.Effect<void>,
  ) => {
    let open = false
    const layer = Layer.effect(
      Sessions,
      Effect.acquireRelease(
        Effect.sync(() => {
          open = true
          log.push('acquire')
          return {
            who: () => (open ? answer() : Effect.die(new Error('the session store is closed'))),
          }
        }),
        () =>
          Effect.sync(() => {
            open = false
            log.push('release')
          }),
      ),
    )
    let asked = 0
    const hub = Effect.runSync(RemoteServer.liveHub([ItemSource]))
    const served = serveFetch({
      server: RemoteServer.make({ entities: [ItemSource] }),
      resolvePrincipal: () =>
        Effect.flatMap(Sessions, sessions => {
          asked += 1
          return sessions.who()
        }),
      layer: () => layer,
      live: hub,
      revalidate: { every: '20 millis' },
      diagnostics,
    })
    const post = (body: unknown) =>
      served(
        new Request('http://worker.test/remote', { method: 'POST', body: JSON.stringify(body) }),
        undefined,
      )
    const liveBody = {
      operation: 'live',
      payload: {
        version: REMOTE_PROTOCOL_VERSION,
        requirements: [{ entity: 'Item', id: 'a', fields: ['name'] }],
        after: 0,
      },
    }
    return { post, liveBody, asked: () => asked }
  }

  it('closes the layer once an answer is sent', async () => {
    const log: string[] = []
    const { post } = scoped(log, () => Effect.succeed('admin'))
    const response = await post({
      operation: 'read',
      payload: {
        version: REMOTE_PROTOCOL_VERSION,
        requests: [{ entity: 'Item', id: 'a', fields: ['name'] }],
      },
    })
    expect(response.status).toBe(200)
    expect(log).toEqual(['acquire', 'release'])
  })

  it('keeps it open while a live stream asks again, and closes it when the client leaves', async () => {
    rows.set('a', { id: 'a', name: 'Anchor' })
    const log: string[] = []
    const { post, liveBody, asked } = scoped(log, () => Effect.succeed('admin'))
    const response = await post(liveBody)
    const reader = response.body!.getReader()
    await readRawFrame(reader)
    // The open, then three checks, each against a store still open.
    await waitFor(() => asked() >= 4)
    expect(log).toEqual(['acquire'])
    await reader.cancel()
    await waitFor(() => log.length === 2)
    expect(log).toEqual(['acquire', 'release'])
    const after = asked()
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(asked()).toBe(after)
  })

  it('ends a stream whose check breaks with an error frame that says nothing of it', async () => {
    rows.set('a', { id: 'a', name: 'Anchor' })
    let calls = 0
    const { post, liveBody } = scoped([], () =>
      (calls += 1) === 1 ? Effect.succeed('admin') : Effect.die(new Error('secret internals')),
    )
    const response = await post(liveBody)
    const frames = await readAllFrames(response.body!.getReader())
    expect(frames).toHaveLength(2)
    expect(frames[0]).toBe(opening)
    const [event, data] = frames[1]!.split('\n')
    expect(event).toBe('event: error')
    expect(JSON.parse(data!.slice('data: '.length))).toEqual({
      message: 'Internal error',
      incident: expect.stringMatching(/^[0-9a-f]{16}$/),
    })
  })

  it('reports what broke a stream as a ServerDefect', async () => {
    rows.set('a', { id: 'a', name: 'Anchor' })
    let calls = 0
    const reported: Array<string> = []
    const { post, liveBody } = scoped(
      [],
      () =>
        (calls += 1) === 1 ? Effect.succeed('admin') : Effect.die(new Error('secret internals')),
      diagnostic => Effect.sync(() => reported.push(`${diagnostic._tag} ${diagnostic.message}`)),
    )
    await readAllFrames((await post(liveBody)).body!.getReader())
    expect(reported).toEqual([expect.stringMatching(/^ServerDefect [^]*Error: secret internals/)])
  })

  it('refuses an interval that is not longer than zero', () => {
    expect(() =>
      serveFetch({
        server: RemoteServer.make({ entities: [ItemSource] }),
        resolvePrincipal: () => Effect.succeed('admin'),
        layer: () => Layer.empty,
        revalidate: { every: '0 millis' },
      }),
    ).toThrow('revalidate.every must be longer than zero')
  })
})
