/** A client and a server with a real wire between them, whatever carries it. */
import { Effect, Layer, Result } from 'effect'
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
import { serveFetch } from '../src/fetch.js'
import { RemoteServer, type ServerDefinition } from '../src/index.js'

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

/** Effect's own RPC over HTTP, whose codec refuses to send what is not JSON. */
const overRpc = async <A, E>(
  server: ServerDefinition<null>,
  ask: Effect.Effect<A, E, RemoteClient>,
): Promise<Asked<A, E>> => {
  const collected = Diagnostics.collect()
  const web = HttpRouter.toWebHandler(
    RpcServer.layer(RemoteRpc).pipe(
      Layer.provide(RemoteRpc.toLayer(RemoteServer.handlers(server, null))),
      Layer.provide(Layer.succeed(Diagnostics.Reporter, collected.report)),
      Layer.provide(RpcServer.layerProtocolHttp({ path: '/rpc' })),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )
  const { fetcher, sent } = overheard(request => web.handler(request))
  const client = Layer.unwrap(
    Effect.map(RpcClient.make(RemoteRpc), made => Remote.clientLayer(made)),
  ).pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: 'http://worker.test/rpc' })),
    Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer]),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetcher)),
  )
  try {
    const answer = await Effect.runPromise(ask.pipe(Effect.result, Effect.provide(client)))
    return { answer, reported: collected.reported, sent: sent() }
  } finally {
    await web.dispose()
  }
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

/** Every way an answer reaches a client. The first two carry live changes. */
export const transports = [
  ['an RpcServer route', overRpc],
  ['serveFetch', overFetch],
  ['RemoteServer.answer', overJson],
] as const
export const liveTransports = transports.slice(0, 2)
