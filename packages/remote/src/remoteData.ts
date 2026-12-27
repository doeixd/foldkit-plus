/**
 * Effect's AsyncResult has no NotFound state and carries failures as a Cause.
 * Remote needs to distinguish a missing row and store a serialisable
 * RemoteError alongside the previous value.
 */
import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import * as RemoteDataMembers from './remoteDataMembers.js'
import { carriedJson } from './runtimeJson.js'
import type { RemoteUnreachable } from './wire.js'

export interface RemoteError {
  readonly _tag: string
  readonly message: string
  /**
   * A refused mutation's refusal, encoded as the server sent it. Read it
   * decoded, by its mutation, with `Data.refusal`.
   */
  readonly refusal?: unknown
  /**
   * Why the server refused who is asking (`_tag: 'Unauthenticated'` or
   * `'Forbidden'`), when it said. Read it with `RemoteData.denied`.
   */
  readonly reason?: string | undefined
  /**
   * The id the server reported a failure of its own under, when that is what
   * this is. Read it with `RemoteData.incident`.
   */
  readonly incident?: string | undefined
}

/**
 * The server would not answer who is asking: their session ended or was
 * never there (`Unauthenticated`, a 401), or they may not (`Forbidden`, a
 * 403). `reason` is the server's sentence, when it gave one. Not a mutation's
 * declared `refusal`, which the server answered and `Data.refusal` reads.
 */
export const Denied = defineTaggedUnion({
  Unauthenticated: { reason: Schema.Option(Schema.String) },
  Forbidden: { reason: Schema.Option(Schema.String) },
})
export type Denied = typeof Denied.Type

/** The tags `denied` reads: a `RemoteError`'s `_tag` is open, for any failure a transport reports. */
const denials: ReadonlySet<string> = new Set<Denied['_tag']>(['Unauthenticated', 'Forbidden'])
const isDenial = (tag: string): tag is Denied['_tag'] => denials.has(tag)
const deny = { Unauthenticated: Denied.Unauthenticated, Forbidden: Denied.Forbidden }

/** Typed by the error class, so renaming its tag is a type error here. */
const unreachable: RemoteUnreachable['_tag'] = 'Unreachable'

export type RemoteData<A> =
  | { readonly _tag: 'Initial' }
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Ready'; readonly value: A }
  | { readonly _tag: 'Refreshing'; readonly value: A }
  | { readonly _tag: 'Failed'; readonly error: RemoteError; readonly previous?: A }
  | { readonly _tag: 'NotFound' }

export const remoteErrorSchema = Schema.Struct({
  _tag: Schema.String,
  message: Schema.String,
  refusal: Schema.optional(carriedJson),
  reason: Schema.optional(Schema.String),
  incident: Schema.optional(Schema.String),
})

/**
 * What `RemoteData.render` tells the `data` branch about the value it is
 * given: whether a newer answer is on its way, and whether this one is what
 * was last known good before a read failed. It is one tag rather than two
 * booleans because a value cannot be both at once, and a type that can say so
 * invites a view to handle a state that never arrives. Fold it with
 * `Freshness.match`.
 */
export const Freshness = defineTaggedUnion({
  Fresh: {},
  Refreshing: {},
  Stale: { error: remoteErrorSchema },
})
export type Freshness = typeof Freshness.Type

const fresh = Freshness.Fresh()
const refreshing = Freshness.Refreshing()

/** A `RemoteData` schema, so a projection that reads remote state is typed. */
// A projection is rebuilt on every Model change (a Surface's `model` callback
// runs per dependency computation), so the schema for a value schema is built
// once and shared: the value schema is a module-level constant in practice.
const remoteDataSchemas = new WeakMap<object, Schema.Schema<unknown>>()

export const remoteDataSchema = <A>(
  value: Schema.Schema<A>,
): Schema.Codec<RemoteData<A>, unknown> => {
  const cached = remoteDataSchemas.get(value)
  if (cached !== undefined) return cached as Schema.Codec<RemoteData<A>, unknown>
  const built = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('Initial') }),
    Schema.Struct({ _tag: Schema.Literal('Loading') }),
    Schema.Struct({ _tag: Schema.Literal('Ready'), value }),
    Schema.Struct({ _tag: Schema.Literal('Refreshing'), value }),
    Schema.Struct({
      _tag: Schema.Literal('Failed'),
      error: remoteErrorSchema,
      previous: Schema.optional(value),
    }),
    Schema.Struct({ _tag: Schema.Literal('NotFound') }),
  ]) as unknown as Schema.Codec<RemoteData<A>, unknown>
  remoteDataSchemas.set(value, built as Schema.Schema<unknown>)
  return built
}

/** The value types of a struct of `RemoteData`, which `RemoteData.all` gathers. */
export type RemoteDataValues<Entries extends Readonly<Record<string, RemoteData<unknown>>>> = {
  readonly [Key in keyof Entries]: Entries[Key] extends RemoteData<infer Value> ? Value : never
}

/**
 * Which entry decides `RemoteData.all`: lower wins, and a tie goes to the
 * first key. Among entries that all hold a value, a `Refreshing` outranks a
 * `Ready`, so the result is as fresh as its stalest entry.
 */
const precedence = <A>(data: RemoteData<A>): number =>
  dataMatch(data, {
    Failed: () => 0,
    NotFound: () => 1,
    Initial: () => 2,
    Loading: () => 3,
    Refreshing: () => 4,
    Ready: () => 5,
  })

/**
 * `RemoteData.answered`: whether the read has an answer: `Ready`, `Refreshing`,
 * `Failed` or `NotFound`. `Initial` and `Loading` are still waiting for one.
 */
export const dataAnswered = <A>(data: RemoteData<A>): boolean =>
  dataMatch(data, {
    Initial: () => false,
    Loading: () => false,
    Ready: () => true,
    Refreshing: () => true,
    Failed: () => true,
    NotFound: () => true,
  })

/**
 * `RemoteData.held`: the value the read holds, if any: `Ready`'s,
 * `Refreshing`'s, or the last one a failed refresh kept (`Failed`'s `previous`).
 */
export const dataHeld = <A>(data: RemoteData<A>): Option.Option<A> =>
  dataMatch(data, {
    Initial: Option.none,
    Loading: Option.none,
    Ready: Option.some,
    Refreshing: Option.some,
    Failed: (_, previous) => previous,
    NotFound: Option.none,
  })

/** `RemoteData.match`: exhaustive, omitting a state is a compile error. */
export const dataMatch = <A, R>(
  data: RemoteData<A>,
  cases: {
    readonly Initial: () => R
    readonly Loading: () => R
    readonly Ready: (value: A) => R
    readonly Refreshing: (value: A) => R
    readonly Failed: (error: RemoteError, previous: Option.Option<A>) => R
    readonly NotFound: () => R
  },
): R => {
  switch (data._tag) {
    case 'Initial':
      return cases.Initial()
    case 'Loading':
      return cases.Loading()
    case 'Ready':
      return cases.Ready(data.value)
    case 'Refreshing':
      return cases.Refreshing(data.value)
    case 'Failed':
      return cases.Failed(
        data.error,
        data.previous === undefined ? Option.none() : Option.some(data.previous),
      )
    case 'NotFound':
      return cases.NotFound()
  }
}

/**
 * `RemoteData.render`: the view-oriented fold: the six states as the three
 * things a view actually draws, under the policy that useful data stays on
 * screen. A value that is being refetched, or that a later read failed to
 * replace, still reaches `data` — with `freshness` saying which — instead of
 * being replaced by a spinner or an error the reader cannot act on.
 *
 * ```ts
 * RemoteData.render(model.user, {
 *   loading: () => UserSkeleton(),
 *   notFound: () => NoSuchUser(),
 *   failed: error => ErrorView(error),
 *   data: (user, freshness) => UserView({ user, dimmed: freshness._tag !== 'Fresh' }),
 * })
 * ```
 *
 * `notFound` is its own branch and not optional: a row the server answered
 * for and does not have is neither loading nor a failure, and drawing it as
 * either is a spinner that never ends or an error nobody can fix.
 *
 * This does not replace `match`, which is the exhaustive fold over the states
 * themselves. Reach for `match` when the six states really do draw
 * differently, and for this when they draw the usual three ways.
 */
export const dataRender = <A, R>(
  data: RemoteData<A>,
  cases: {
    readonly loading: () => R
    readonly notFound: () => R
    readonly failed: (error: RemoteError) => R
    readonly data: (value: A, freshness: Freshness) => R
  },
): R => {
  switch (data._tag) {
    case 'Initial':
    case 'Loading':
      return cases.loading()
    case 'NotFound':
      return cases.notFound()
    case 'Ready':
      return cases.data(data.value, fresh)
    case 'Refreshing':
      return cases.data(data.value, refreshing)
    case 'Failed':
      return data.previous === undefined
        ? cases.failed(data.error)
        : cases.data(data.previous, Freshness.Stale({ error: data.error }))
  }
}

/**
 * `RemoteData.denied`: the denial a failure was, typed, or none for any other
 * failure (a network error, a protocol mismatch): what to read before telling a
 * reader to sign in again.
 *
 * ```ts
 * Option.match(RemoteData.denied(error), {
 *   onNone: () => 'Could not load',
 *   onSome: Denied.match({ Unauthenticated: () => 'Sign in again', Forbidden: () => 'Not yours' }),
 * })
 * ```
 */
export const dataDenied = (error: RemoteError): Option.Option<Denied> =>
  // tag-check: open — a RemoteError carries any transport failure's tag.
  isDenial(error._tag)
    ? Option.some(deny[error._tag]({ reason: Option.fromUndefinedOr(error.reason) }))
    : Option.none()

/**
 * `RemoteData.incident`: the id of a failure on the server's side: it broke
 * rather than refused, its `message` says nothing of what broke, and the server
 * reported the cause under this id, for a person to quote. None for every
 * refusal, and for a failure this side of the wire.
 *
 * ```ts
 * Option.match(RemoteData.incident(error), {
 *   onNone: () => error.message,
 *   onSome: id => `Something went wrong on our side. Reference: ${id}`,
 * })
 * ```
 */
export const dataIncident = (error: RemoteError): Option.Option<string> =>
  Option.fromUndefinedOr(error.incident)

/**
 * `RemoteData.isUnreachable`: whether nothing answered (`RemoteUnreachable`):
 * the request was not sent, or what came back was no Remote answer, so a write
 * may or may not have run. A failure the server answered (a refusal, a denial)
 * is not one.
 */
export const dataIsUnreachable = (error: RemoteError): boolean =>
  // tag-check: open — a RemoteError carries any transport failure's tag.
  error._tag === unreachable

/**
 * `RemoteData.all`: several reads as one, so a view that needs all of them
 * draws once. The first state any entry is in decides the result, in this
 * order: `Failed` (the first failed key's error), `NotFound`, `Initial`,
 * `Loading`. When every entry holds a value the result is `Refreshing` if any
 * entry is, else `Ready`. A failure carries `previous` only when every entry
 * still held a value (a `Ready`, a `Refreshing`, or a `Failed` with its own
 * `previous`), so `render` draws that set stale rather than an error alone.
 * With no entries the result is `Ready` of an empty struct.
 *
 * A view that wants another order folds each read with `match` instead.
 *
 * ```ts
 * RemoteData.all({ project, owner }) // RemoteData<{ project: Project; owner: User }>
 * ```
 */
export const dataAll = <const Entries extends Readonly<Record<string, RemoteData<unknown>>>>(
  entries: Entries,
): RemoteData<RemoteDataValues<Entries>> => {
  const keys = Object.keys(entries)
  const decisive = keys.reduce<RemoteData<unknown> | undefined>(
    (best, key) =>
      best === undefined || precedence(entries[key]!) < precedence(best) ? entries[key] : best,
    undefined,
  )
  const held = keys.map(key => [key, dataHeld(entries[key]!)] as const)
  const values = held.every(([, value]) => Option.isSome(value))
    ? Option.some(
        Object.fromEntries(
          held.flatMap(([key, value]) => (Option.isSome(value) ? [[key, value.value]] : [])),
        ) as RemoteDataValues<Entries>,
      )
    : Option.none()
  if (decisive === undefined) return { _tag: 'Ready', value: {} as RemoteDataValues<Entries> }
  return dataMatch<unknown, RemoteData<RemoteDataValues<Entries>>>(decisive, {
    Failed: error =>
      Option.match(values, {
        onNone: () => ({ _tag: 'Failed', error }),
        onSome: previous => ({ _tag: 'Failed', error, previous }),
      }),
    NotFound: () => ({ _tag: 'NotFound' }),
    Initial: () => ({ _tag: 'Initial' }),
    Loading: () => ({ _tag: 'Loading' }),
    Ready: () => ({ _tag: 'Ready', value: Option.getOrThrow(values) }),
    Refreshing: () => ({ _tag: 'Refreshing', value: Option.getOrThrow(values) }),
  })
}

/** `RemoteData.map`: the held value changed by `f`, the state kept. */
export const dataMap = <A, B>(data: RemoteData<A>, f: (value: A) => B): RemoteData<B> => {
  switch (data._tag) {
    case 'Ready':
      return { _tag: 'Ready', value: f(data.value) }
    case 'Refreshing':
      return { _tag: 'Refreshing', value: f(data.value) }
    case 'Failed':
      return data.previous === undefined
        ? { _tag: 'Failed', error: data.error }
        : { _tag: 'Failed', error: data.error, previous: f(data.previous) }
    case 'Initial':
    case 'Loading':
    case 'NotFound':
      return data
  }
}

// A namespace, not an object, so a page keeps only the members it reads (rule 29);
// exported under the type's name. `RemoteData.schema` is `remoteDataSchema`: the
// schema for a value schema, so a `RemoteData` can be embedded in a hand-written
// Model schema, not only through `Remote.select`.
export { RemoteDataMembers as RemoteData }
