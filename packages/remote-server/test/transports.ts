/** A client and a server with a real wire between them, whatever carries it. */
import { Effect, Fiber, Layer, Result } from 'effect'
import { FetchHttpClient, HttpRouter, HttpServer } from 'effect/http'
import { RpcClient, RpcSerialization, RpcServer } from 'effect/rpc'
import {
  CacheStore,
  Diagnostics,
  Remote,
  RemoteClient,
  RemoteRpc,
  type Diagnostic,
} from 'foldkit-remote'
import { httpWithLive } from 'foldkit-remote/live'
import { port } from 'foldkit-remote/port'
import { serveFetch } from '../src/fetch.js'
import { RemoteServer, type ServerDefinition } from '../src/index.js'
import { servePort } from '../src/port.js'

export type Asked<A, E> = {
  readonly answer: Result.Result<A, E>
  readonly reported: ReadonlyArray<Diagnostic>
  /** Everything the server sent, as text. */
  readonly sent: string
}

/** A server whose answers' text is kept, event streams included. */
const overheard = (serve: (request: Request) => Promise<Response>) => {
  const chunks: Array<string> = []
  const decoder = new TextDecoder()
  const fetcher: typeof fetch = async (input, init) => {
    const response = await serve(new Request(String(input), init))
    const heard = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, out) => {
        chunks.push(decoder.decode(chunk, { stream: true }))
        out.enqueue(chunk)
      },
    })
    return new Response(response.body?.pipeThrough(heard) ?? null, response)
  }
  return { fetcher, sent: () => chunks.join('') }
}

/** Effect's own RPC over HTTP, in the format `serialization` gives: its codec, not ours, encodes the answer. */
const overRpc =
  (serialization: Layer.Layer<RpcSerialization.RpcSerialization>) =>
  async <A, E>(
    server: ServerDefinition<null>,
    ask: Effect.Effect<A, E, RemoteClient>,
  ): Promise<Asked<A, E>> => {
    const collected = Diagnostics.collect()
    const web = HttpRouter.toWebHandler(
      RpcServer.layer(RemoteRpc).pipe(
        Layer.provide(RemoteRpc.toLayer(RemoteServer.handlers(server, null))),
        Layer.provide(Layer.succeed(Diagnostics.Reporter, collected.report)),
        Layer.provide(RpcServer.layerProtocolHttp({ path: '/rpc' })),
        Layer.provide(serialization),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    )
    const { fetcher, sent } = overheard(request => web.handler(request))
    const client = Layer.unwrap(
      Effect.map(RpcClient.make(RemoteRpc), made => Remote.clientLayer(made)),
    ).pipe(
      Layer.provide(RpcClient.layerProtocolHttp({ url: 'http://worker.test/rpc' })),
      Layer.provide([serialization, FetchHttpClient.layer]),
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetcher)),
    )
    try {
      const answer = await Effect.runPromise(ask.pipe(Effect.result, Effect.provide(client)))
      return { answer, reported: collected.reported, sent: sent() }
    } finally {
      await web.dispose()
    }
  }

/** `servePort` over a `MessageChannel`, whose messages are values and not text. */
const overPort = async <A, E>(
  server: ServerDefinition<null>,
  ask: Effect.Effect<A, E, RemoteClient>,
): Promise<Asked<A, E>> => {
  const collected = Diagnostics.collect()
  const chunks: Array<string> = []
  const { port1, port2 } = new MessageChannel()
  port1.addEventListener('message', event => chunks.push(JSON.stringify(event.data)))
  const answer = await Effect.runPromise(
    Effect.gen(function* () {
      const serving = yield* Effect.forkDetach(
        servePort(RemoteServer.handlers(server, null), port2).pipe(
          Effect.provideService(Diagnostics.Reporter, collected.report),
        ),
      )
      const answered = yield* ask.pipe(Effect.result, Effect.provide(port(() => port1)))
      yield* Fiber.await(serving)
      return answered
    }),
  )
  return { answer, reported: collected.reported, sent: chunks.join('') }
}

/** `Remote.http` to `RemoteServer.answer`: `JSON.stringify` both ways, which drops what it cannot say. */
const overJson = async <A, E>(
  server: ServerDefinition<null>,
  ask: Effect.Effect<A, E, RemoteClient>,
): Promise<Asked<A, E>> => {
  const collected = Diagnostics.collect()
  const chunks: Array<string> = []
  const client = Remote.clientLayer(
    Remote.json(async request => {
      const answered = await Effect.runPromise(
        RemoteServer.answer(RemoteServer.handlers(server, null), JSON.parse(request)).pipe(
          Effect.provideService(Diagnostics.Reporter, collected.report),
        ),
      )
      const text = JSON.stringify(answered.body)
      chunks.push(text)
      return JSON.parse(text)
    }),
  )
  const answer = await Effect.runPromise(ask.pipe(Effect.result, Effect.provide(client)))
  return { answer, reported: collected.reported, sent: chunks.join('') }
}

/** An endpoint's `fetch`: JSON for the calls, an event stream for live, and answers kept in a cache. */
const overFetch = async <A, E>(
  server: ServerDefinition<null>,
  ask: Effect.Effect<A, E, RemoteClient>,
): Promise<Asked<A, E>> => {
  const collected = Diagnostics.collect()
  const serve = serveFetch({
    server,
    resolvePrincipal: () => Effect.succeed(null),
    layer: () => Layer.succeed(Diagnostics.Reporter, collected.report),
    cache: { store: CacheStore.memory(), visitor: null },
  })
  const { fetcher, sent } = overheard(request => serve(request, undefined))
  const client = Remote.clientLayer(httpWithLive('http://worker.test/remote', { fetch: fetcher }))
  const answer = await Effect.runPromise(ask.pipe(Effect.result, Effect.provide(client)))
  return { answer, reported: collected.reported, sent: sent() }
}

/** Every way an answer reaches a client. All but the last carry live changes. */
export const transports = [
  ['an RpcServer route', overRpc(RpcSerialization.layerJson)],
  ['an RpcServer route in binary', overRpc(RpcSerialization.layerSchemaBinary())],
  ['servePort', overPort],
  ['serveFetch', overFetch],
  ['RemoteServer.answer', overJson],
] as const
export const liveTransports = transports.slice(0, -1)
