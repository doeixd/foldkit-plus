/**
 * The transport seam: the `RemoteClient` Effect service, the RPC client it is
 * built from, the wire-to-client reconstructions, and the mutation call.
 */
import {
  Cause,
  Context,
  type Duration,
  Effect,
  Exit,
  Match,
  Option,
  Result,
  Schema,
  Stream,
} from 'effect'
import { withCallTimeout } from './deadline.js'
import type { RelationRequirement, Requirement } from './requirement.js'
import type { LiveCursor, LiveEvent } from './liveState.js'
import type { MutationDescriptor } from './mutationDescriptor.js'
import type { ConnectionChange } from './optimistic.js'
import { redactedFields } from './redacted.js'
import type { RemoteError } from './remoteData.js'
import {
  MutationRequest,
  MutationResult,
  QueryRequest,
  QueryResult,
  ReadBatch,
  ReadBatchResult,
  type ConnectionChangeSchema,
  RemoteLiveError,
  RemoteLiveRefused,
  RemoteForbidden,
  RemotePrincipalChanged,
  RemoteUnauthenticated,
  RemoteMutationError,
  RemoteProtocolError,
  RemoteQueryError,
  RemoteReadError,
  RemoteUnreachable,
  type LiveChange,
  type LiveRequirement,
  type RowRevision,
  type RowToken,
} from './wire.js'

/**
 * The transport boundary. `foldkit-remote` never talks to a transport directly;
 * it depends on this Effect service, which a later phase wires to Effect RPC.
 * A read, a query or a mutation nothing answered fails `RemoteUnreachable`.
 */
export class RemoteClient extends Context.Service<
  RemoteClient,
  {
    readonly read: (
      batch: Schema.Schema.Type<typeof ReadBatch>,
    ) => Effect.Effect<
      Schema.Schema.Type<typeof ReadBatchResult>,
      RemoteReadError | RemoteProtocolError | RemoteUnauthenticated | RemoteUnreachable
    >
    readonly query: (
      request: Schema.Schema.Type<typeof QueryRequest>,
    ) => Effect.Effect<
      Schema.Schema.Type<typeof QueryResult>,
      RemoteQueryError | RemoteUnauthenticated | RemoteUnreachable
    >
    readonly mutate: (
      request: Schema.Schema.Type<typeof MutationRequest>,
    ) => Effect.Effect<
      Schema.Schema.Type<typeof MutationResult>,
      | RemoteMutationError
      | RemoteForbidden
      | RemoteUnauthenticated
      | RemotePrincipalChanged
      | RemoteUnreachable
    >
    readonly live: (request: {
      readonly requirements: ReadonlyArray<Requirement>
      /** The lists read live, each as its read sends it. */
      readonly queries: ReadonlyArray<Schema.Schema.Type<typeof QueryRequest>>
      readonly after: LiveCursor
      /** Rows of `requirements` held to a read-after token: `LiveRequirement.floors`. */
      readonly floors?: ReadonlyArray<Schema.Schema.Type<typeof RowToken>> | undefined
      /** Rows of `requirements` held whole at a revision: `LiveRequirement.revisions`. */
      readonly revisions?: ReadonlyArray<Schema.Schema.Type<typeof RowRevision>> | undefined
    }) => Stream.Stream<
      LiveEvent,
      RemoteLiveError | RemoteLiveRefused | RemoteProtocolError | RemoteUnauthenticated
    >
  }
>()('foldkit-remote/RemoteClient') {}

/**
 * Whom a read or a query is sent as, where one `RemoteClient` serves several
 * principals at once (one server-side client answering many users): a session
 * id or a principal's key, provided by whoever asks, around the request. The
 * coalescer joins and batches a request only with others asked as the same,
 * and runs each batch in the context of one of its own askers, so a transport
 * that reads who it sends as from that context sends each as its own (#767).
 * A client that serves one principal at a time, as a page's does, needs none.
 */
export const AskedAs = Context.Reference<Option.Option<string>>('foldkit-remote/AskedAs', {
  defaultValue: () => Option.none(),
})

/**
 * The methods an Effect RPC client for `RemoteRpc` exposes. `R` is the
 * environment a handler needs; it defaults to `never`, which is what a real
 * transport client satisfies. `RemoteServer.handlers` returns this type with its
 * own `R`, so the two sides cannot drift apart.
 *
 * `TransportError` is what the transport itself may fail with on top of the
 * declared errors: `RpcClientError` for the client `RpcClient.make` builds,
 * `never` for in-process handlers.
 */
export interface RemoteRpcClient<R = never, TransportError = never> {
  readonly FoldkitRemoteRead: (
    payload: Schema.Schema.Type<typeof ReadBatch>,
  ) => Effect.Effect<
    Schema.Schema.Type<typeof ReadBatchResult>,
    RemoteReadError | RemoteProtocolError | RemoteUnauthenticated | TransportError,
    R
  >
  readonly FoldkitRemoteQuery: (
    payload: Schema.Schema.Type<typeof QueryRequest>,
  ) => Effect.Effect<
    Schema.Schema.Type<typeof QueryResult>,
    RemoteQueryError | RemoteUnauthenticated | TransportError,
    R
  >
  readonly FoldkitRemoteMutate: (
    payload: Schema.Schema.Type<typeof MutationRequest>,
  ) => Effect.Effect<
    Schema.Schema.Type<typeof MutationResult>,
    | RemoteMutationError
    | RemoteForbidden
    | RemoteUnauthenticated
    | RemotePrincipalChanged
    | TransportError,
    R
  >
  readonly FoldkitRemoteLive: (
    payload: Schema.Schema.Type<typeof LiveRequirement>,
  ) => Stream.Stream<
    Schema.Schema.Type<typeof LiveChange>,
    | RemoteLiveError
    | RemoteLiveRefused
    | RemoteProtocolError
    | RemoteUnauthenticated
    | TransportError,
    R
  >
}

/**
 * A client over a JSON transport (`Remote.json`, `Remote.http`): a mutation
 * nothing answered fails `RemoteUnreachable`, its only error of its own.
 */
export type RemoteJsonClient = RemoteRpcClient<never, RemoteUnreachable>

/** Reconstructs the client's `ConnectionChange` from the wire's flattened edge. */
export const connectionChangeOf = (
  change: Schema.Schema.Type<typeof ConnectionChangeSchema>,
): ConnectionChange => {
  const edge = { key: change.edge.key, ref: { entity: change.edge.entity, id: change.edge.id } }
  return Match.valueTags(change, {
    Insert: ({ connection, position }): ConnectionChange => ({
      _tag: 'Insert',
      connection,
      position,
      edge,
    }),
    Remove: ({ connection }): ConnectionChange => ({ _tag: 'Remove', connection, edge }),
  })
}

/** Reconstructs the client's `LiveEvent` from the wire's flattened `LiveChange`. */
export const liveEventOf = (change: Schema.Schema.Type<typeof LiveChange>): LiveEvent => {
  switch (change._tag) {
    case 'EntityPatched':
      return {
        _tag: 'EntityPatched',
        ref: { entity: change.entity, id: change.id },
        values: change.values,
        changed: change.changed,
        cursor: change.cursor,
        ...(change.revision === undefined ? {} : { revision: change.revision }),
      }
    case 'EntityDeleted':
      return {
        _tag: 'EntityDeleted',
        ref: { entity: change.entity, id: change.id },
        cursor: change.cursor,
      }
    case 'ConnectionInsert':
      return {
        _tag: 'ConnectionInsert',
        connection: change.connection,
        position: change.position,
        edge: { key: change.edge.key, ref: { entity: change.edge.entity, id: change.edge.id } },
        cursor: change.cursor,
      }
    case 'ConnectionRemove':
      return {
        _tag: 'ConnectionRemove',
        connection: change.connection,
        edge: { key: change.edge.key, ref: { entity: change.edge.entity, id: change.edge.id } },
        cursor: change.cursor,
      }
    case 'ConnectionInvalidate':
      return { _tag: 'ConnectionInvalidate', connection: change.connection, cursor: change.cursor }
  }
}

export const remoteError = (error: {
  readonly _tag: string
  readonly message: string
  readonly refusal?: unknown
  readonly reason?: string | undefined
  readonly incident?: string | undefined
}): RemoteError => ({
  _tag: error._tag,
  message: error.message,
  ...(error.refusal === undefined ? {} : { refusal: error.refusal }),
  ...(error.reason === undefined ? {} : { reason: error.reason }),
  ...(error.incident === undefined ? {} : { incident: error.incident }),
})

/**
 * A client call whose defect (a throw, a `die`) fails with `Defect` instead,
 * logged with its cause. A defect sends no Message, so the read or write it
 * belonged to would wait for good. Interruption passes through: an abandoned
 * read still reports as abandoned.
 */
export const defectAsFailure = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | { readonly _tag: 'Defect'; readonly message: string }, R> =>
  Effect.catchDefect(effect, defect =>
    Effect.logError('foldkit-remote: a client call died', defect).pipe(
      Effect.andThen(
        Effect.fail({
          _tag: 'Defect' as const,
          message: defect instanceof Error ? defect.message : String(defect),
        }),
      ),
    ),
  )

/**
 * A new operation's identity: random, so unique across clients and reloads.
 * `randomUUID` exists only in a secure context, so a page served over plain
 * HTTP draws 128 random bits from `getRandomValues`, which exists in all.
 */
export const mintOperation = (): string =>
  typeof globalThis.crypto.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0'),
      ).join('')

/** What a mutation is sent with, beside its input and request id. */
export interface SendOptions {
  readonly keys?: ReadonlyArray<string> | undefined
  /**
   * The operation's identity across clients, the same on each retry of it:
   * minted here when not given, so a retry must pass the one first sent.
   */
  readonly operation?: string | undefined
  /** What the client shows of each entity's rows, for the answer to carry (`Data.mutate` sends it). */
  readonly shown?: ReadonlyArray<RelationRequirement> | undefined
  /** When the reader acted, as `Data.mutate` predicted it: sent for the server to take. */
  readonly now?: number | undefined
  /** The first pages of the lists the client judges the write moves, for the answer to carry. */
  readonly lists?: ReadonlyArray<Schema.Schema.Type<typeof QueryRequest>> | undefined
  /** How long this send waits for its answer, over the client's `timeout`. */
  readonly timeout?: Duration.Input | undefined
  /**
   * Who the write was made for, as an answer named them, `null` a visitor:
   * refused as anyone else (#405).
   */
  readonly principal?: string | null | undefined
}

/**
 * Sends a mutation, and gives the server's answer as it came. The answer says
 * the write applied, whatever its `output` reads as, so nothing here decodes it.
 */
export const sendMutation = Effect.fn('Remote.mutate')(function* <
  Name extends string,
  Input,
  Output,
>(
  mutation: MutationDescriptor<Name, Input, Output>,
  input: Input,
  requestId: string,
  options: SendOptions = {},
) {
  const { keys, shown, now, lists, principal } = options
  const operation = options.operation ?? (yield* Effect.sync(mintOperation))
  yield* Effect.annotateCurrentSpan({ mutation: mutation.name, requestId, operation })
  const client = yield* RemoteClient
  const encoded = yield* Schema.encodeUnknownEffect(mutation.Input)(input).pipe(
    Effect.catchTag('SchemaError', error =>
      Effect.fail(new RemoteMutationError({ message: error.message })),
    ),
  )
  const result = yield* withCallTimeout(
    client.mutate({
      requestId,
      operation,
      mutation: mutation.name,
      input: encoded,
      ...(keys === undefined ? {} : { keys }),
      ...(now === undefined ? {} : { now }),
      ...(shown === undefined || shown.length === 0 ? {} : { shown }),
      ...(lists === undefined || lists.length === 0 ? {} : { lists }),
      ...(principal === undefined ? {} : { principal }),
    }),
    options.timeout,
  )
  return {
    output: result.output,
    entities: result.entities,
    connections: (result.connections ?? []).map(connectionChangeOf),
    deleted: result.deleted ?? [],
    read: result.read,
    lists: result.lists,
    principal: result.principal,
    after: result.after,
  }
})

/** Why an answer's `output` is not its mutation's `Output`: never quoting one the Schema redacts. */
const unreadOutput = (
  mutation: MutationDescriptor<string, any, any, any>,
  error: unknown,
): string =>
  redactedFields(mutation.Output).length > 0
    ? 'its Output holds a Redacted part'
    : error instanceof Error
      ? error.message
      : String(error)

/**
 * An answer's `output`, read by its mutation's `Output`; or why it is not one.
 * It never throws, since an `update` reads it: an `Output` that has to wait to
 * decode, or whose own code throws, is one that does not read.
 */
export const outputOf = <Output>(
  mutation: MutationDescriptor<string, any, Output, any>,
  output: unknown,
): Result.Result<Output, string> =>
  Exit.match(Schema.decodeUnknownExit(mutation.Output)(output), {
    onFailure: cause => Result.fail(unreadOutput(mutation, Cause.squash(cause))),
    onSuccess: Result.succeed,
  })

/**
 * `Remote.mutate` as a standalone effect, so `Remote.mutateInto` can reuse it
 * without the object literal referencing itself. An answer whose `output` the
 * mutation's `Output` does not read fails, saying the write was made.
 */
export const mutateRemote = Effect.fnUntraced(function* <Name extends string, Input, Output>(
  mutation: MutationDescriptor<Name, Input, Output>,
  input: Input,
  requestId: string,
  options: SendOptions = {},
) {
  const answer = yield* sendMutation(mutation, input, requestId, options)
  if (answer.output === undefined) {
    return yield* new RemoteMutationError({
      message: `${mutation.name} was applied, and the server could not send what it answered`,
    })
  }
  const output = yield* Schema.decodeUnknownEffect(mutation.Output)(answer.output).pipe(
    Effect.catchTag('SchemaError', error =>
      Effect.fail(
        new RemoteMutationError({
          message: `${mutation.name} was applied, and what it answered is not its Output: ${unreadOutput(mutation, error)}`,
        }),
      ),
    ),
  )
  return { ...answer, output }
})
