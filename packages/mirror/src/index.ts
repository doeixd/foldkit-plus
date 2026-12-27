/**
 * `foldkit-mirror` — a Model slice kept in the URL or a key-value store.
 *
 * The Model is the only truth. A mirror names a slice of it (a writable
 * projection over field refs) and keeps an external keyed string store in
 * step with it: the slice is written to the store whenever it changes, and
 * read back into the Model on navigation or cold load. The URL query string
 * and Effect's `KeyValueStore` are the two stores; a mirror is not an owner,
 * and it is last-write-wins with no log, which is what separates it from
 * `foldkit-sync`. See `docs/design/MIRROR.md`.
 */
import { Duration, Effect, Option, Result, Schema, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { mapMessage, type Command } from 'foldkit/command'
import { defineMessageUnion } from 'foldkit/message'
import * as Navigation from 'foldkit/navigation'
import type { RoutingConfig } from 'foldkit/runtime'
import * as Subscription from 'foldkit/subscription'
import type { EntryWithoutKeepAlive } from 'foldkit/subscription'
import type * as Update from 'foldkit/update'
import type { Url } from 'foldkit/url'
import { jsonForm } from 'foldkit-surface/json-form'
import {
  Diagnostics,
  Projection,
  type Contract,
  type FieldRef,
  RefTypeId,
  type Wiring,
  type WritableProjection,
} from 'foldkit-surface'
import { cookieTooLarge, storeMalformed, storeUnread, storeUnwritten } from './diagnostics.js'
import { own, put, table } from './record.js'

export type {
  CookieTooLarge,
  MirrorDiagnostic,
  StoreMalformed,
  StoreUnread,
  StoreUnwritten,
} from './diagnostics.js'

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** The keys a mirror holds in a store, as the store holds them: strings. */
export type Encoded = Readonly<Record<string, string>>

/** The read entry's dependencies: the encoded slice, as a Struct so Foldkit can compare it. */
export interface MirrorDependencies {
  readonly keys: Encoded
}

/** One write to a store: the keys to set, the keys to drop, and how the URL should record it. */
export interface MirrorWrite {
  readonly set: Encoded
  readonly remove: ReadonlyArray<string>
  /** `push` adds a history entry; `replace` does not. A store without history ignores it. */
  readonly intent: 'push' | 'replace'
}

/**
 * A keyed string store a mirror writes to and reads from. Errors are the
 * store's to absorb: a mirror is disposable state, and a failed write must
 * not fail the application.
 */
export interface MirrorStore<R = never> {
  readonly read: Effect.Effect<Encoded | undefined, never, R>
  readonly write: (write: MirrorWrite) => Effect.Effect<void, never, R>
}

/** `MirrorStore.url`: where in the URL the keys live. */
export type UrlLocation = 'search' | 'hash'

/** Splits a same-origin href into its three parts; `search` and `hash` keep their leading `?`/`#`. */
const splitHref = (href: string): { pathname: string; search: string; hash: string } => {
  const hashAt = href.indexOf('#')
  const hash = hashAt < 0 ? '' : href.slice(hashAt)
  const rest = hashAt < 0 ? href : href.slice(0, hashAt)
  const searchAt = rest.indexOf('?')
  return {
    pathname: searchAt < 0 ? rest : rest.slice(0, searchAt),
    search: searchAt < 0 ? '' : rest.slice(searchAt),
    hash,
  }
}

/** The keys a query string holds among `owned`, in URL order. */
const readParams = (query: string, owned: ReadonlyArray<string>): Encoded => {
  const params = new URLSearchParams(
    query.startsWith('?') || query.startsWith('#') ? query.slice(1) : query,
  )
  const out: Record<string, string> = {}
  for (const key of owned) {
    const value = params.get(key)
    if (value !== null) put(out, key, value)
  }
  return out
}

/** `href` with the mirror's keys set and dropped in its location; every other key, the path, and the other part stay. */
export const applyToHref = (
  href: string,
  write: Pick<MirrorWrite, 'set' | 'remove'>,
  location: UrlLocation = 'search',
): string => {
  const parts = splitHref(href)
  const current = location === 'search' ? parts.search : parts.hash
  const params = new URLSearchParams(current.slice(1))
  for (const key of write.remove) params.delete(key)
  for (const [key, value] of Object.entries(write.set)) params.set(key, value)
  const query = params.toString()
  const next = query === '' ? '' : `${location === 'search' ? '?' : '#'}${query}`
  return location === 'search'
    ? `${parts.pathname}${next}${parts.hash}`
    : `${parts.pathname}${parts.search}${next}`
}

const currentHref = (): string | undefined => {
  const loc = (globalThis as { location?: Location }).location
  return loc === undefined ? undefined : `${loc.pathname}${loc.search}${loc.hash}`
}

// `wrote` hears each href the store writes, before Foldkit answers it with a
// `UrlChanged`, in the same uninterruptible step.
const urlStoreReporting = (
  owned: ReadonlyArray<string>,
  location: UrlLocation,
  wrote: (href: string) => void,
): MirrorStore => ({
  read: Effect.sync(() => {
    const href = currentHref()
    if (href === undefined) return undefined
    const parts = splitHref(href)
    return readParams(location === 'search' ? parts.search : parts.hash, owned)
  }),
  write: write =>
    Effect.uninterruptible(
      Effect.suspend(() => {
        // Outside a browser (SSR, a test without a DOM) there is no URL to write.
        const href = currentHref()
        if (href === undefined) return Effect.void
        const next = applyToHref(href, write, location)
        if (next === href) return Effect.void
        wrote(next)
        return write.intent === 'push' ? Navigation.pushUrl(next) : Navigation.replaceUrl(next)
      }),
    ),
})

// Writes a URL mirror awaits the echo of; far more than a burst ever leaves.
const MAX_AWAITED = 64

const urlStore = (owned: ReadonlyArray<string>, location: UrlLocation): MirrorStore =>
  urlStoreReporting(owned, location, () => {})

const KV_VERSION = 1

const KvDocument = Schema.Struct({
  version: Schema.Number,
  scope: Schema.optional(Schema.String),
  keys: Schema.Record(Schema.String, Schema.String),
})

const kvStore = (options: {
  readonly key: string
  readonly scope?: string | undefined
}): MirrorStore<KeyValueStore.KeyValueStore> => {
  const decode = Schema.decodeUnknownResult(Schema.fromJsonString(KvDocument))
  const encode = Schema.encodeSync(Schema.fromJsonString(KvDocument))
  return {
    read: Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const raw = yield* Effect.result(kv.get(options.key))
      if (Result.isFailure(raw)) {
        yield* Diagnostics.report(storeUnread(options.key, raw.failure))
        return undefined
      }
      if (raw.success === undefined) return undefined
      const document = decode(raw.success)
      if (Result.isFailure(document))
        yield* Diagnostics.report(storeMalformed(options.key, document.failure.message))
      // Another version, another scope, or malformed: disposable, so drop it and start clean.
      if (
        Result.isFailure(document) ||
        document.success.version !== KV_VERSION ||
        document.success.scope !== options.scope
      ) {
        const removed = yield* Effect.result(kv.remove(options.key))
        if (Result.isFailure(removed))
          yield* Diagnostics.report(storeUnwritten(options.key, removed.failure))
        return undefined
      }
      return document.success.keys
    }),
    write: write =>
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore
        const text = encode({
          version: KV_VERSION,
          ...(options.scope === undefined ? {} : { scope: options.scope }),
          keys: write.set,
        })
        const outcome = yield* Effect.result(
          Object.keys(write.set).length === 0 ? kv.remove(options.key) : kv.set(options.key, text),
        )
        if (Result.isFailure(outcome))
          yield* Diagnostics.report(storeUnwritten(options.key, outcome.failure))
      }),
  }
}

/** `Mirror.cookie`'s attributes; each default is what a cookie the browser writes needs. */
export interface CookieAttributes {
  /** Default `/`, so every page sends it. */
  readonly path?: string | undefined
  /** Default none: the host that set it, and no other. */
  readonly domain?: string | undefined
  /** Default `Lax`: sent on a navigation and a same-site post, never a cross-site post. */
  readonly sameSite?: 'Strict' | 'Lax' | 'None' | undefined
  /**
   * Default `auto`: `Secure` on an https page, or for an https request on the
   * server. Behind a proxy that terminates TLS the server's request is http,
   * so a cookie it sets has no `Secure`: set `true` in production there.
   */
  readonly secure?: boolean | 'auto' | undefined
  /** How long the browser keeps it; default 365 days. */
  readonly maxAge?: Duration.Input | undefined
}

/** A cookie mirror's cookie, its attributes checked once, when it is declared. */
interface CookieSpec {
  readonly name: string
  readonly owned: ReadonlyArray<string>
  readonly attributes: ReadonlyArray<string>
  readonly secure: boolean | 'auto'
  readonly maxAge: number
  readonly maxBytes: number
}

// RFC 6265's cookie-name (an RFC 7230 token), and an attribute value: no
// control, space or `;`, so neither can end the header's field or add another.
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const ATTRIBUTE_VALUE = /^[!-:<-~]+$/

const cookieSpec = (
  name: string,
  owned: ReadonlyArray<string>,
  attributes: CookieAttributes,
  maxBytes: number,
): CookieSpec => {
  const refuse = (why: string): never => {
    throw new Error(`Mirror.cookie("${name}"): ${why}`)
  }
  if (!COOKIE_NAME.test(name))
    refuse("a cookie name is a token: letters, digits and !#$%&'*+-.^_`|~")
  const path = attributes.path ?? '/'
  if (!path.startsWith('/') || !ATTRIBUTE_VALUE.test(path))
    refuse(`the path "${path}" starts with / and holds no space, control or ;`)
  const domain = Option.fromUndefinedOr(attributes.domain)
  if (Option.exists(domain, domain => !/^[0-9A-Za-z.-]+$/.test(domain)))
    refuse('a domain holds letters, digits, dots and hyphens only')
  const sameSite = attributes.sameSite ?? 'Lax'
  const secure = attributes.secure ?? 'auto'
  // A browser refuses a `SameSite=None` cookie without `Secure`.
  if (sameSite === 'None' && secure !== true) refuse('SameSite=None needs secure: true')
  const maxAge = Math.floor(
    Duration.toSeconds(Duration.fromInputUnsafe(attributes.maxAge ?? '365 days')),
  )
  if (!Number.isFinite(maxAge)) refuse('maxAge is a finite duration')
  if (!(maxAge > 0)) refuse('maxAge is longer than a second')
  if (!(maxBytes > 0)) refuse('maxBytes is a positive number')
  return {
    name,
    owned,
    attributes: [
      `Path=${path}`,
      ...Option.match(domain, { onNone: () => [], onSome: domain => [`Domain=${domain}`] }),
      `SameSite=${sameSite}`,
    ],
    secure,
    maxAge,
    maxBytes,
  }
}

/** The mirror's keys a `Cookie` header (or `document.cookie`) holds: none for a cookie past `maxBytes`. */
const keysOfCookie = (spec: CookieSpec, header: string): Encoded => {
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== spec.name) continue
    const value = part.slice(at + 1).trim()
    // The first of two cookies by one name is the one of the longer path, as browsers send them.
    return spec.name.length + 1 + value.length > spec.maxBytes ? {} : readParams(value, spec.owned)
  }
  return {}
}

/**
 * The `Set-Cookie` value keeping `keys`, or clearing the cookie when there are
 * none; the length of its `name=value` when that is past `maxBytes`. The keys
 * are form-encoded, which leaves only characters a cookie's value allows.
 */
const setCookieOf = (
  spec: CookieSpec,
  keys: Encoded,
  https: boolean,
): Result.Result<string, number> => {
  const value = new URLSearchParams(Object.entries(keys)).toString()
  const pair = `${spec.name}=${value}`
  if (pair.length > spec.maxBytes) return Result.fail(pair.length)
  const secure = spec.secure === 'auto' ? https : spec.secure
  return Result.succeed(
    [
      pair,
      ...spec.attributes,
      `Max-Age=${value === '' ? 0 : spec.maxAge}`,
      ...(secure ? ['Secure'] : []),
    ].join('; '),
  )
}

const documentOf = (): Option.Option<Document> =>
  Option.fromUndefinedOr((globalThis as { document?: Document }).document)

// Outside a browser (a server, a test without a DOM) there is no cookie to read or write.
const cookieStore = (spec: CookieSpec): MirrorStore => ({
  read: Effect.sync(() =>
    Option.match(documentOf(), {
      onNone: () => undefined,
      onSome: document => keysOfCookie(spec, document.cookie),
    }),
  ),
  write: write =>
    Option.match(documentOf(), {
      onNone: () => Effect.void,
      onSome: document =>
        Result.match(
          setCookieOf(
            spec,
            write.set,
            (globalThis as { location?: Location }).location?.protocol === 'https:',
          ),
          {
            onFailure: bytes => Diagnostics.report(cookieTooLarge(spec.name, bytes, spec.maxBytes)),
            onSuccess: line =>
              Effect.sync(() => {
                document.cookie = line
              }),
          },
        ),
    }),
})

/** An in-memory store that records its writes, for tests and for a mirror with no host. */
export interface MemoryStore extends MirrorStore {
  /** What the store holds now. */
  readonly current: () => Encoded | undefined
  /** Every write, in order. */
  readonly writes: ReadonlyArray<MirrorWrite>
}

const memoryStore = (initial?: Encoded): MemoryStore => {
  let held: Encoded | undefined = initial
  const writes: MirrorWrite[] = []
  return {
    read: Effect.sync(() => held),
    write: write =>
      Effect.sync(() => {
        writes.push(write)
        const next: Record<string, string> = { ...(held ?? {}) }
        for (const key of write.remove) delete next[key]
        for (const [key, value] of Object.entries(write.set)) put(next, key, value)
        held = next
      }),
    current: () => held,
    writes,
  }
}

export const MirrorStore = {
  /** The URL's query string (or hash), through `foldkit/navigation`. `owned` are the keys the mirror may touch. */
  url: urlStore,
  /** One JSON document under `key` in Effect's `KeyValueStore`, scoped and versioned. */
  kv: kvStore,
  memory: memoryStore,
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/** Mirror's Message cases, for `defineMessageUnion({ ...Mirror.messages, … })`. */
export const mirrorMessageCases = {
  /** A store was read (`mirror.restore`); `keys` are what it held for the mirror named. */
  MirrorRestored: { name: Schema.String, keys: Schema.Record(Schema.String, Schema.String) },
} satisfies Record<string, Schema.Struct.Fields>

export interface MirrorRestored {
  readonly _tag: 'MirrorRestored'
  readonly name: string
  readonly keys: Encoded
}

export type MirrorMessage = MirrorRestored

// ---------------------------------------------------------------------------
// Key codecs
// ---------------------------------------------------------------------------

/** A key's text form and back; the decode names what is wrong when it fails. */
interface KeyCodec {
  readonly decode: (text: string) => Result.Result<unknown, string>
  readonly encode: (value: unknown) => string
}

const failure = (message: string): Result.Result<never, string> => Result.fail(message)

/**
 * A key's codec, from an override or derived from the field: the field's
 * encoded form of the initial value says whether the key is text, a number,
 * a boolean, or JSON, and the field schema validates whatever was parsed.
 */
const codecFor = (
  field: Schema.Codec<unknown, unknown, never, never>,
  initial: unknown,
  override: Schema.Codec<unknown, string, never, never> | undefined,
): KeyCodec => {
  if (override !== undefined) {
    const decode = Schema.decodeUnknownResult(override)
    const encode = Schema.encodeSync(override)
    return {
      decode: text => Result.mapError(decode(text), error => error.message),
      encode: value => encode(value),
    }
  }
  // The text is read back, so the field is written as the JSON its Schema
  // reads: a Set as it stands is `{}`, and the key would be dropped (#1016).
  const form = jsonForm('A mirrored field', field)
  const encodeField = Schema.encodeSync(form)
  const decodeField = Schema.decodeUnknownResult(form)
  const shape = typeof encodeField(initial)
  const validate = (candidate: unknown) =>
    Result.mapError(decodeField(candidate), error => error.message)
  return {
    decode: text => {
      switch (shape) {
        case 'string':
          return validate(text)
        case 'number': {
          const value = text.trim() === '' ? Number.NaN : Number(text)
          return Number.isNaN(value) ? failure(`"${text}" is not a number`) : validate(value)
        }
        case 'boolean':
          return text === 'true' || text === 'false'
            ? validate(text === 'true')
            : failure(`"${text}" is not "true" or "false"`)
        default: {
          try {
            return validate(JSON.parse(text))
          } catch {
            return failure(`"${text}" is not JSON`)
          }
        }
      }
    },
    encode: value => {
      const encoded = encodeField(value)
      return shape === 'string' || shape === 'number' || shape === 'boolean'
        ? String(encoded)
        : JSON.stringify(encoded)
    },
  }
}

// ---------------------------------------------------------------------------
// Mirrors
// ---------------------------------------------------------------------------

/** The value type of a field schema. */
type TypeOf<S> = S extends { readonly Type: infer T } ? T : never

/**
 * The slice a mirror keeps: field refs straight from `App.model`, or a
 * writable projection over them (`Projection.pick`, `Projection.compose`),
 * the same object `foldkit-sync` replicates.
 */
export type Slice = WritableProjection<any, any> | readonly FieldRef<any, any, string>[]

/** The Struct fields of a slice. */
export type SliceFields<S extends Slice> =
  S extends WritableProjection<any, infer Fields>
    ? Fields
    : S extends readonly FieldRef<any, any, string>[]
      ? {
          readonly [R in S[number] as R[typeof RefTypeId]['key']]: R[typeof RefTypeId]['Schema']
        }
      : never

/** The Model a slice is of. */
export type SliceRoot<S extends Slice> =
  S extends WritableProjection<infer Root, any>
    ? Root
    : S extends readonly FieldRef<infer Root, any, string>[]
      ? Root
      : never

/** The value a slice reads. */
export type SliceValue<S extends Slice> = Schema.Struct.Type<SliceFields<S>>

const projectionOf = <S extends Slice>(
  slice: S,
): WritableProjection<SliceRoot<S>, SliceFields<S>> =>
  (Array.isArray(slice)
    ? Projection.pick(...(slice as readonly FieldRef<any, any, string>[]))
    : slice) as WritableProjection<SliceRoot<S>, SliceFields<S>>

/** How one field is kept: its store key, its history intent, whether its default is written, and its text codec. */
export interface KeyOptions<Value> {
  /** The store key; default the field name. */
  readonly key?: string | undefined
  /** Whether a change of this key adds a history entry; default `push`. Only the URL has history. */
  readonly history?: 'push' | 'replace' | undefined
  /** Write the key even when the value is the initial one; default false, so a default is elided. */
  readonly keep?: boolean | undefined
  /** The text codec; default derived from the field schema. */
  readonly codec?: Schema.Codec<Value, string, never, never> | undefined
}

export interface MirrorConfig<S extends Slice, Name extends string = string> {
  /** Names the mirror in its contract and its Messages; default from the kind and keys. */
  readonly name?: Name | undefined
  /** The slice: field refs (`[App.model.filter, App.model.q]`) or a writable projection over them. */
  readonly fields: S
  readonly keys?:
    | { readonly [K in keyof SliceFields<S>]?: KeyOptions<TypeOf<SliceFields<S>[K]>> }
    | undefined
  /** The Model's initial value, when the application was built without one; defaults are read from it. */
  readonly initial?: SliceRoot<S> | undefined
  /**
   * How long a changed slice waits before it is written; a newer change
   * supersedes a pending write. Browsers rate-limit history writes, so the
   * URL waits 50 ms by default; a store waits 250 ms.
   */
  readonly throttle?: Duration.Input | undefined
}

export interface UrlMirrorConfig<
  S extends Slice,
  Name extends string = string,
> extends MirrorConfig<S, Name> {
  /** Where in the URL the keys live; default the query string. */
  readonly location?: UrlLocation | undefined
}

export interface KvMirrorConfig<S extends Slice, Name extends string = string> extends MirrorConfig<
  S,
  Name
> {
  /** The store key the mirror's document lives under; also the mirror's name unless one is given. */
  readonly key: Name
  /** A user, a tenant: a document of another scope is discarded rather than restored. */
  readonly scope?: string | undefined
}

export interface CookieMirrorConfig<
  S extends Slice,
  Name extends string = string,
> extends MirrorConfig<S, Name> {
  /** The cookie's name, a token (`cart`); also the mirror's name. */
  readonly name: Name
  readonly attributes?: CookieAttributes | undefined
  /**
   * The most the cookie's `name=value` may hold, in bytes; default 4096, what
   * every browser keeps. A slice encoded past it is not written, and a cookie
   * past it is read as holding nothing.
   */
  readonly maxBytes?: number | undefined
}

/** One key that failed to decode; the field keeps its initial value. */
export interface DecodeIssue {
  readonly key: string
  readonly message: string
}

export interface Decoded<Value> {
  /** The fields the store named and decoded. */
  readonly value: Partial<Value>
  readonly issues: ReadonlyArray<DecodeIssue>
}

/**
 * A synchronous pre-init step: `Bootstrap` / Flags into the initial Model.
 * Pure: no Commands, no Messages, no Effects. It runs inside `init(flags, url)`
 * before the first render, when the store's keys are already in hand (Flags the
 * server embedded, a synchronous read, a test fixture). `Wiring.init` is the
 * other lifecycle: startup Commands after the Model exists, such as the
 * key-value mirror's `restore`, whose answer arrives later through `update`.
 * Compose steps with `Mirror.bootstrap`; a step that changes nothing returns
 * the Model it was given. Deliberately not part of `Wiring`, so the two
 * lifecycles cannot be confused.
 */
export type Bootstrap<AppModel> = (model: AppModel) => AppModel

/**
 * A Model slice kept in a store. `Value` is the slice's value type; the keys,
 * codecs, and intents are values on the mirror, not type parameters.
 * `Mirror.url` and `Mirror.kv` add the `reduce` their store calls for.
 */
export interface Mirror<
  AppModel,
  Value extends Record<string, unknown>,
  R = never,
  Name extends string = string,
> {
  readonly kind: 'url' | 'kv' | 'cookie' | 'memory'
  readonly name: Name
  /** Store key per field. */
  readonly keys: Readonly<Record<keyof Value & string, string>>
  /** For `Module`: observes the slice, owns nothing. */
  readonly contract: Contract
  /** The store's keys for a Model, defaults elided unless a key is `keep`. */
  readonly encode: (model: AppModel) => Encoded
  /** The fields a store's keys name; a key that fails to decode is an issue, not a value. */
  readonly decode: (keys: Encoded) => Decoded<Value>
  /**
   * The Model with a store's keys as the whole slice: a key the store lacks,
   * or one that fails to decode, is the initial value.
   */
  readonly fromKeys: (model: AppModel, keys: Encoded) => AppModel
  /**
   * The Model with a store's keys applied to the fields it still holds at
   * their initial value, so a change made before the store answered is kept.
   */
  readonly restoreKeys: (model: AppModel, keys: Encoded) => AppModel
  /**
   * A pre-init step applying pre-read keys before the first render:
   * `restoreKeys`, so a store step composed after a URL step (a `reduce` of
   * the starting URL) keeps the URL's values. Takes the store's keys as the
   * store holds them (`Encoded`), which is what Flags carry when the server
   * embedded the store's document. A URL mirror inherits this too; its URL
   * step is `(model) => reduce(model, url)`.
   */
  readonly bootstrap: (keys: Encoded) => Bootstrap<AppModel>
  /** A link: the keys of `model` with `patch` applied, on `base` (default the current URL, else `/`). */
  readonly href: (model: AppModel, patch?: Partial<Value>, base?: string) => string
  /**
   * A Command that reads the store and yields `MirrorRestored` for this
   * mirror. Until the Model holds what it answered, writes wait.
   */
  readonly restore: Command<MirrorMessage, never, R>
  /** One Subscription entry, `<name>.mirror`: writes the store when the encoded slice changes. */
  readonly subscriptions: {
    readonly [K in `${Name}.mirror`]: EntryWithoutKeepAlive<AppModel, never, MirrorDependencies, R>
  }
}

/** A slice kept in the URL. */
export interface UrlMirror<
  AppModel,
  Value extends Record<string, unknown>,
  Name extends string = string,
> extends Mirror<AppModel, Value, never, Name> {
  readonly kind: 'url'
  /**
   * The Model with the URL's keys (a Foldkit `Url` or an href) as the whole
   * slice: `fromKeys`. For the starting URL; a later one is `urlChanged`'s.
   */
  readonly reduce: (model: AppModel, url: Url | string) => AppModel
  /**
   * The Model after a `UrlChanged`: `reduce`, unless the URL is the echo of
   * one of this mirror's writes or leaves its keys as it last read or wrote
   * them (a path change, another mirror's write), when the Model is returned
   * as it is. An echo can land after newer edits, and reading it would undo
   * them.
   */
  readonly urlChanged: (model: AppModel, url: Url | string) => AppModel
  /**
   * How this mirror joins an assembly: it routes the application's URL Message
   * (a variant with a `url` field, tagged `tag`) into `urlChanged`, reads the URL at
   * startup, and brings its Subscriptions and contract. Several URL mirrors share
   * the URL Message.
   */
  readonly wiring: <const Tag extends string>(tag: Tag) => UrlMirrorWiring<AppModel, Tag>
}

/** The Message a URL mirror routes: the application's URL variant. */
export type UrlChangedMessage<Tag extends string> = {
  readonly _tag: Tag
  readonly url: Url
}

export type UrlMirrorWiring<AppModel, Tag extends string> = Wiring<
  AppModel,
  UrlChangedMessage<Tag>
> & {
  readonly onUrl: (model: AppModel, url: Url) => AppModel
}

/** `Mirror.routing`'s config: the application's own `init`, `update` and routing, and the URL mirrors to read. */
export interface MirrorRoutingConfig<
  AppModel,
  Message extends { readonly _tag: string },
  Tag extends Message['_tag'],
  Args extends ReadonlyArray<unknown>,
  InitReturn extends { readonly model: AppModel },
  UpdateReturn extends { readonly model: AppModel },
> {
  readonly mirrors: readonly [UrlMirror<AppModel, any, any>, ...UrlMirror<AppModel, any, any>[]]
  /** The tag of the Message `routing.onUrlChange` makes. */
  readonly urlChanged: Tag
  /** `(url) => …`, or `(flags, url) => …` for an application with flags. */
  readonly init: (...args: [...Args, Url]) => InitReturn
  readonly update: (model: AppModel, message: Message) => UpdateReturn
  readonly routing: {
    readonly onUrlRequest: (request: Navigation.UrlRequest) => Message
    readonly onUrlChange: (url: Url) => Extract<Message, UrlChangedMessage<Tag>>
  }
}

/** `init`, `update` and `routing` for `Runtime.makeApplication`, with the mirrors reading every URL. */
export interface MirrorRouting<
  AppModel,
  Message,
  Args extends ReadonlyArray<unknown>,
  InitReturn,
  UpdateReturn,
> {
  readonly init: (...args: [...Args, Url]) => InitReturn
  readonly update: (model: AppModel, message: Message) => UpdateReturn
  readonly routing: RoutingConfig<Message>
}

export type KvMirrorWiring<AppModel> = Wiring<
  AppModel,
  MirrorRestored,
  KeyValueStore.KeyValueStore
> & {
  readonly init: Update.Step<AppModel, MirrorRestored, KeyValueStore.KeyValueStore>
}

/**
 * A key-value mirror folded under one of the application's own Message
 * variants, from `Mirror.fold`. Calling it reduces the mirror's
 * `MirrorRestored` into the Model; `restore` and `init` yield the wrapper
 * Message instead of `MirrorRestored`, with the lift recorded so Story and
 * Scene can resolve `restore` by the answer the store gives.
 */
export interface MirrorFold<AppModel, ParentMessage> {
  (model: AppModel, message: MirrorRestored): Update.Return<AppModel, ParentMessage>
  /** `restore`, lifted: yields the wrapper Message for this mirror's answer. */
  readonly restore: Command<ParentMessage, never, KeyValueStore.KeyValueStore>
  /** A Step for `init`: the Model unchanged, and `restore` to run. */
  readonly init: Update.Step<AppModel, ParentMessage, KeyValueStore.KeyValueStore>
}

/** A slice kept in Effect's `KeyValueStore`. */
export interface KvMirror<
  AppModel,
  Value extends Record<string, unknown>,
  Name extends string = string,
> extends Mirror<AppModel, Value, KeyValueStore.KeyValueStore, Name> {
  readonly kind: 'kv'
  /** The Model with a `MirrorRestored` for this mirror applied: `restoreKeys`; another mirror's is ignored. */
  readonly reduce: (model: AppModel, message: MirrorRestored) => AppModel
  /**
   * How this mirror joins an assembly: it routes its own `MirrorRestored` into
   * `reduce`, runs `restore` at startup, and brings its Subscriptions and
   * contract. Other key-value mirrors share the `MirrorRestored` tag.
   */
  readonly wiring: () => KvMirrorWiring<AppModel>
}

/**
 * A slice kept in one cookie, which the server reads for a render and the
 * browser writes when the slice changes. A cookie is the visitor's to edit:
 * `keysOf` and `decode` check its shape, and what the application trusts
 * (a price, a permission) it checks again.
 */
export interface CookieMirror<
  AppModel,
  Value extends Record<string, unknown>,
  Name extends string = string,
> extends Mirror<AppModel, Value, never, Name> {
  readonly kind: 'cookie'
  /**
   * The mirror's keys a `Cookie` header holds (`request.headers.get('cookie')`,
   * or `document.cookie`), for `bootstrap` or `decode`: only the keys it owns,
   * and none from a cookie past `maxBytes`.
   */
  readonly keysOf: (cookieHeader: string | null) => Encoded
  /**
   * The `Set-Cookie` value keeping the slice of `model`, for a server's answer
   * (a form posted without scripts): it clears the cookie when the slice is at
   * its defaults, and `Secure` is `auto`'s for `request.url`. `None` when the
   * slice encodes past `maxBytes`: the browser keeps the cookie it holds.
   */
  readonly setCookie: (model: AppModel, request: { readonly url: string }) => Option.Option<string>
  /**
   * How this mirror joins an assembly: its Subscription, which writes the
   * cookie, and its contract. It reads nothing at startup; `bootstrap` does,
   * from the request's cookie on the server or `document.cookie` in a browser.
   */
  readonly wiring: () => Wiring<AppModel, never>
}

/** One runtime's store, for a mirror's writes: the keys its Model has yet to take in, and the writes waiting on that. */
interface Session {
  pending: Option.Option<Encoded>
  readonly waiting: Set<() => void>
}

const nameOf = (
  kind: Mirror<unknown, Record<string, unknown>>['kind'],
  keys: ReadonlyArray<string>,
  given: string | undefined,
): string => given ?? `${kind}(${keys.join(',')})`

// A URL key belongs to one mirror per application; the same mirror may be
// declared again (a module re-evaluated, a test), another may not take it.
const claimed = new WeakMap<object, Map<string, string>>()

const claim = (
  owner: object,
  location: UrlLocation,
  keys: ReadonlyArray<string>,
  name: string,
): void => {
  let byKey = claimed.get(owner)
  if (byKey === undefined) {
    byKey = new Map()
    claimed.set(owner, byKey)
  }
  for (const key of keys) {
    const at = `${location}:${key}`
    const holder = byKey.get(at)
    if (holder !== undefined && holder !== name) {
      throw new Error(
        `Mirror.url: key "${key}" in the ${location} is already mirrored by "${holder}"; "${name}" cannot mirror it too`,
      )
    }
    byKey.set(at, name)
  }
}

/** An application a mirror is declared over: its identity token, and its initial Model when it has one. */
export interface MirrorApp<AppModel> {
  readonly owner: object
  readonly initial?: AppModel | undefined
}

/** A Foldkit `Url` carries `search` and `hash` without their `?` and `#`; an href has them. */
const withPrefix = (prefix: '?' | '#', part: string): string =>
  part === '' || part.startsWith(prefix) ? part : `${prefix}${part}`

const hrefOf = (url: Url | string): string =>
  typeof url === 'string'
    ? url
    : `${url.pathname}${withPrefix(
        '?',
        Option.getOrElse(url.search, () => ''),
      )}${withPrefix(
        '#',
        Option.getOrElse(url.hash, () => ''),
      )}`

const make = <S extends Slice, R, Name extends string>(
  app: MirrorApp<SliceRoot<S>>,
  kind: Mirror<unknown, Record<string, unknown>>['kind'],
  store: MirrorStore<R>,
  config: MirrorConfig<S, Name> & { readonly location?: UrlLocation | undefined },
  throttle: Duration.Input,
  // Names one runtime's store, so writes wait for that runtime's restore; none
  // for the URL, which startup reads before the first write.
  sessionKey: Option.Option<Effect.Effect<object, never, R>>,
) => {
  type AppModel = SliceRoot<S>
  type Value = SliceValue<S>
  const fields = projectionOf(config.fields)
  const names = Object.keys(fields.schema.fields)
  const options = (config.keys ?? {}) as Readonly<Record<string, KeyOptions<unknown> | undefined>>
  const initial = config.initial ?? app.initial
  if (initial === undefined) {
    throw new Error(
      `Mirror.${kind}: defaults are read from the initial Model, so build the application with \`initial\` or pass \`initial\` in the config`,
    )
  }
  const initialSlice = fields.get(initial) as Readonly<Record<string, unknown>>
  const location = config.location ?? 'search'

  const keyOf = table<string>()
  const fieldOf = table<string>()
  const codecs: Record<string, KeyCodec> = {}
  const history = table<'push' | 'replace'>()
  const keep = new Set<string>()
  const initialText = table<string>()
  for (const field of names) {
    const option = options[field]
    const key = option?.key ?? field
    if (fieldOf[key] !== undefined) {
      throw new Error(
        `Mirror: fields "${fieldOf[key]}" and "${field}" both use the key "${key}"; give one another key`,
      )
    }
    keyOf[field] = key
    fieldOf[key] = field
    codecs[field] = codecFor(
      fields.schema.fields[field] as Schema.Codec<unknown, unknown, never, never>,
      initialSlice[field],
      option?.codec as Schema.Codec<unknown, string, never, never> | undefined,
    )
    history[field] = option?.history ?? 'push'
    if (option?.keep === true) keep.add(field)
    initialText[field] = codecs[field].encode(initialSlice[field])
  }
  const owned = names.map(field => keyOf[field]!)
  const name = nameOf(kind, owned, config.name) as Name
  if (kind === 'url') claim(app.owner, location, owned, name)

  // A field's text, remembered by the value's identity: the write entry
  // encodes the slice on every Model change and `href` on every render, and a
  // structured field (JSON) costs a stringify each time. Primitives are cheap
  // and have no identity to remember.
  const texts: Record<string, WeakMap<object, string>> = {}
  for (const field of names) texts[field] = new WeakMap()
  const encodeField = (field: string, value: unknown): string => {
    if (typeof value !== 'object' || value === null) return codecs[field]!.encode(value)
    const known = texts[field]!.get(value)
    if (known !== undefined) return known
    const text = codecs[field]!.encode(value)
    texts[field]!.set(value, text)
    return text
  }

  // Two slices a store cannot tell apart are the same slice: a Model keeps
  // its identity when a store reads back what it holds, as it does after its
  // own write to the URL, so Foldkit does not render it again.
  const sameSlice = (
    current: Readonly<Record<string, unknown>>,
    next: Readonly<Record<string, unknown>>,
  ): boolean =>
    names.every(
      field =>
        Object.is(current[field], next[field]) ||
        encodeField(field, current[field]) === encodeField(field, next[field]),
    )

  const encodeSlice = (slice: Readonly<Record<string, unknown>>): Encoded => {
    const out: Record<string, string> = {}
    for (const field of names) {
      const text = encodeField(field, slice[field])
      if (!keep.has(field) && text === initialText[field]) continue
      put(out, keyOf[field]!, text)
    }
    return out
  }
  const encode = (model: AppModel): Encoded =>
    encodeSlice(fields.get(model) as Readonly<Record<string, unknown>>)

  const decode = (keys: Encoded): Decoded<Value> => {
    const value: Record<string, unknown> = {}
    const issues: DecodeIssue[] = []
    for (const field of names) {
      const key = keyOf[field]!
      const text = own(keys, key)
      if (text === undefined) continue
      const decoded = codecs[field]!.decode(text)
      if (Result.isFailure(decoded)) issues.push({ key, message: decoded.failure })
      else put(value, field, decoded.success)
    }
    return { value: value as Partial<Value>, issues }
  }

  const keysOfUrl = (source: Url | string): Encoded => {
    const parts = splitHref(hrefOf(source))
    return readParams(location === 'search' ? parts.search : parts.hash, owned)
  }

  const fromKeys = (model: AppModel, keys: Encoded): AppModel => {
    const decoded = decode(keys).value as Readonly<Record<string, unknown>>
    const next = { ...initialSlice, ...decoded }
    return sameSlice(fields.get(model) as Readonly<Record<string, unknown>>, next)
      ? model
      : fields.set(model, next as never)
  }

  // The fields a restore of `keys` would change in a slice whose text per
  // field is `textOf`: those still at their initial text, since a change the
  // user made before the store answered wins over the store.
  const restorable = (
    textOf: (field: string) => string,
    keys: Encoded,
  ): Readonly<Record<string, unknown>> => {
    const decoded = decode(keys).value as Readonly<Record<string, unknown>>
    const out: Record<string, unknown> = {}
    for (const field of names) {
      if (textOf(field) !== initialText[field] || !Object.hasOwn(decoded, field)) continue
      if (encodeField(field, decoded[field]) !== initialText[field]) put(out, field, decoded[field])
    }
    return out
  }

  const restoreKeys = (model: AppModel, keys: Encoded): AppModel => {
    const current = fields.get(model) as Readonly<Record<string, unknown>>
    const restored = restorable(field => encodeField(field, current[field]), keys)
    return Object.keys(restored).length === 0
      ? model
      : fields.set(model, { ...current, ...restored } as never)
  }

  const href = (model: AppModel, patch?: Partial<Value>, base?: string): string => {
    const slice = { ...(fields.get(model) as Readonly<Record<string, unknown>>), ...patch }
    const set = encodeSlice(slice)
    const remove = owned.filter(key => !Object.hasOwn(set, key))
    return applyToHref(base ?? currentHref() ?? '/', { set, remove }, location)
  }

  const contract: Contract = {
    kind: 'mirror',
    name,
    owner: app.owner,
    owns: [],
    observes: fields.dependencies,
    messages: kind === 'kv' ? ['MirrorRestored'] : [],
    metadata: [],
  }

  // Until the Model has taken in what the store held, a write would replace
  // the stored slice with the initial one: the write Subscription starts with
  // the initial Model, before `restore` answers. So per session (one runtime's
  // store) a write waits until its slice is one a restore of the store's keys
  // leaves unchanged. The keys are the latest restore's answer, or, before any
  // answer, what the store holds at the first write, so a mirror nobody
  // restores (a test, a Model kept across a hot reload) writes once its slice
  // agrees with the store.
  const sessions = new WeakMap<object, Session>()
  const sessionOf = (key: object, keys: Encoded): Session => {
    const known = sessions.get(key)
    if (known !== undefined) return known
    const made: Session = { pending: Option.some(keys), waiting: new Set() }
    sessions.set(key, made)
    return made
  }
  const answered = (keys: Encoded): Effect.Effect<void, never, R> =>
    Option.match(sessionKey, {
      onNone: () => Effect.void,
      onSome: key =>
        Effect.map(key, key => {
          const session = sessionOf(key, keys)
          session.pending = Option.some(keys)
          for (const wake of [...session.waiting]) wake()
        }),
    })
  const settled = (encoded: Encoded): Effect.Effect<void, never, R> =>
    Option.match(sessionKey, {
      onNone: () => Effect.void,
      onSome: key =>
        Effect.gen(function* () {
          const at = yield* key
          const session = sessions.get(at) ?? sessionOf(at, (yield* store.read) ?? {})
          const text = (field: string) => own(encoded, keyOf[field]!) ?? initialText[field]!
          yield* Effect.callback<void>(resume => {
            const check = () => {
              const absorbed = Option.match(session.pending, {
                onNone: () => true,
                onSome: keys => Object.keys(restorable(text, keys)).length === 0,
              })
              if (!absorbed) return
              session.pending = Option.none()
              session.waiting.delete(check)
              resume(Effect.void)
            }
            session.waiting.add(check)
            check()
            // A newer slice interrupts this one before the Model took the keys in.
            return Effect.sync(() => session.waiting.delete(check))
          })
        }),
    })

  const restore: Command<MirrorMessage, never, R> = {
    name: `Mirror.restore(${name})`,
    effect: store.read.pipe(
      Effect.map(keys => keys ?? {}),
      Effect.tap(answered),
      Effect.map((keys): MirrorMessage => ({ _tag: 'MirrorRestored', name, keys })),
    ),
  }

  // Writes only what changed, and pushes only for a changed key that pushes:
  // a removal (a key back at its default) never adds a history entry.
  const sync = (encoded: Encoded): Effect.Effect<void, never, R> =>
    Effect.gen(function* () {
      const current = (yield* store.read) ?? {}
      const remove = owned.filter(
        key => !Object.hasOwn(encoded, key) && Object.hasOwn(current, key),
      )
      const changed = owned.filter(
        key => Object.hasOwn(encoded, key) && current[key] !== encoded[key],
      )
      if (remove.length === 0 && changed.length === 0) return
      const intent = changed.some(key => history[fieldOf[key]!] === 'push') ? 'push' : 'replace'
      yield* store.write({ set: encoded, remove, intent })
    })

  const entry: EntryWithoutKeepAlive<AppModel, never, MirrorDependencies, R> = {
    dependenciesSchema: Schema.Struct({ keys: Schema.Record(Schema.String, Schema.String) }),
    modelToDependencies: model => ({ keys: encode(model) }),
    dependenciesToStream: ({ keys }) =>
      Stream.fromEffect(
        settled(keys).pipe(Effect.andThen(sync(keys)), Effect.delay(throttle)),
      ).pipe(Stream.drain),
  }

  const mirror: Mirror<AppModel, Value, R, Name> = {
    kind,
    name,
    keys: keyOf as Readonly<Record<keyof Value & string, string>>,
    contract,
    encode,
    decode,
    fromKeys,
    restoreKeys,
    bootstrap: keys => model => restoreKeys(model, keys),
    href,
    restore,
    subscriptions: { [`${name}.mirror`]: entry } as Mirror<
      AppModel,
      Value,
      R,
      Name
    >['subscriptions'],
  }
  return { mirror, keysOfUrl }
}

/** The store keys a mirror's config names, before `make` builds it: a store that holds them needs them first. */
const ownedKeys = (config: MirrorConfig<Slice>): ReadonlyArray<string> =>
  Object.keys(projectionOf(config.fields).schema.fields).map(
    field =>
      (config.keys as Readonly<Record<string, KeyOptions<unknown> | undefined>> | undefined)?.[
        field
      ]?.key ?? field,
  )

// A mirror's Subscription entries are unbranded so an application can spread them
// into its own `Subscription.make`; wiring hands them over as a branded record.
const brandEntries = <AppModel, R>(
  entries: Readonly<Record<string, EntryWithoutKeepAlive<AppModel, never, MirrorDependencies, R>>>,
): Subscription.Subscriptions<AppModel, never, R> =>
  Subscription.make<AppModel, never, R>()(() => entries)

/**
 * A slice kept in the URL: `Projection.pick(App.model.filter, App.model.q)`
 * as `?filter=…&q=…`, defaults elided, written when it changes (one history
 * write per Model change) and read back with `reduce(model, url)` on
 * `onUrlChange` and on cold load.
 */
export const urlMirror = <S extends Slice, Name extends string = string>(
  app: MirrorApp<SliceRoot<S>>,
  config: UrlMirrorConfig<S, Name>,
): UrlMirror<SliceRoot<S>, SliceValue<S>, Name> => {
  const owned = ownedKeys(config)
  // A write comes back as a `UrlChanged`, and under load it lands after newer
  // edits, even after a second write: reading it would put the older value
  // back (#379). So the mirror keeps the text of its keys in each write whose
  // echo is still to come, and of the URL it last read or wrote; a
  // `UrlChanged` matching either changed nothing of the slice's (an echo, or
  // a write or a path change that left these keys alone).
  const awaited: Array<string> = []
  let seen: Option.Option<string> = Option.none()
  const textOf = (url: Url | string): string => {
    const keys = keysOfUrl(url)
    return JSON.stringify(owned.map(key => own(keys, key) ?? null))
  }
  const { mirror, keysOfUrl } = make(
    app,
    'url',
    urlStoreReporting(owned, config.location ?? 'search', href => {
      const text = textOf(href)
      seen = Option.some(text)
      // Bounded for an application that never routes its URL Message here.
      if (awaited.push(text) > MAX_AWAITED) awaited.shift()
    }),
    config,
    config.throttle ?? '50 millis',
    Option.none(),
  )
  const read = (model: SliceRoot<S>, url: Url | string) => {
    seen = Option.some(textOf(url))
    return mirror.fromKeys(model, keysOfUrl(url))
  }
  const reduce = (model: SliceRoot<S>, url: Url | string) => {
    // A starting URL: no echo of an earlier runtime's write is coming.
    awaited.length = 0
    return read(model, url)
  }
  const urlChanged = (model: SliceRoot<S>, url: Url | string) => {
    const text = textOf(url)
    const echo = awaited.indexOf(text)
    if (echo >= 0) {
      awaited.splice(0, echo + 1)
      return model
    }
    return Option.contains(seen, text) ? model : read(model, url)
  }
  return {
    ...mirror,
    kind: 'url',
    reduce,
    urlChanged,
    wiring: tag => ({
      key: `mirror:${mirror.name}`,
      handles: [tag],
      shared: [tag],
      route: (model, message) =>
        // tag-check: open — `Tag` is the application's URL variant, generic here
        message._tag === tag
          ? Option.some({ model: urlChanged(model, message.url) })
          : Option.none(),
      onUrl: reduce,
      subscriptions: brandEntries(mirror.subscriptions),
      contract: mirror.contract,
    }),
  }
}

/**
 * A slice kept in one cookie named `name`, its keys form-encoded in the
 * value: written from the browser when it changes, read by the server
 * (`keysOf` the request's `Cookie` header, then `bootstrap`) so the first
 * render holds it, and set by a server's answer with `setCookie`. A browser
 * writes it, so it is never `HttpOnly`: keep nothing secret in it.
 */
export const cookieMirror = <S extends Slice, Name extends string = string>(
  app: MirrorApp<SliceRoot<S>>,
  config: CookieMirrorConfig<S, Name>,
): CookieMirror<SliceRoot<S>, SliceValue<S>, Name> => {
  const spec = cookieSpec(
    config.name,
    ownedKeys(config),
    config.attributes ?? {},
    config.maxBytes ?? 4096,
  )
  // No session: the server's render, not a restore, put the cookie's slice
  // in the Model, and a slice the server cleaned (a name it dropped) must
  // still be written.
  const { mirror } = make(
    app,
    'cookie',
    cookieStore(spec),
    config,
    config.throttle ?? 0,
    Option.none(),
  )
  return {
    ...mirror,
    kind: 'cookie',
    keysOf: header => (header === null ? {} : keysOfCookie(spec, header)),
    setCookie: (model, request) =>
      Result.getSuccess(setCookieOf(spec, mirror.encode(model), request.url.startsWith('https:'))),
    wiring: () => ({
      key: `mirror:${mirror.name}`,
      handles: [],
      subscriptions: brandEntries(mirror.subscriptions),
      contract: mirror.contract,
    }),
  }
}

export const Mirror = {
  /** Mirror's Message cases, to spread into the application's union. */
  messages: mirrorMessageCases,

  /**
   * Mirror's Messages as one Schema, for a wrapper variant in the
   * application's union: `GotPrefsMessage: { message: Mirror.Message }`. With
   * a wrapper, `update` matches the application's union exhaustively and
   * `Mirror.fold` reduces what arrives inside it.
   */
  Message: defineMessageUnion(mirrorMessageCases),

  /**
   * A key-value mirror under one wrapper variant of the application's union,
   * the same shape Foldkit gives a Submodel: `toParentMessage` wraps the
   * mirror's `MirrorRestored`, the fold reduces it, and `fold.init` runs the
   * lifted `restore` at startup. One wrapper per mirror: two mirrors that
   * share a variant would each have to reduce the other's answer.
   *
   * @example
   * ```ts
   * const Message = defineMessageUnion({ GotPrefsMessage: { message: Mirror.Message } })
   * const foldPrefs = Mirror.fold(Prefs, message => Message.GotPrefsMessage({ message }))
   *
   * const init = (): Return => foldPrefs.init(initial)
   * const update = (model: Model, message: Message): Return =>
   *   Message.match(message, {
   *     GotPrefsMessage: ({ message }) => foldPrefs(model, message),
   *   })
   * ```
   */
  fold: <AppModel, Value extends Record<string, unknown>, Name extends string, ParentMessage>(
    mirror: KvMirror<AppModel, Value, Name>,
    toParentMessage: (message: MirrorRestored) => ParentMessage,
  ): MirrorFold<AppModel, ParentMessage> => {
    const restore = mapMessage(mirror.restore, toParentMessage)
    const fold = (model: AppModel, message: MirrorRestored) => ({
      model: mirror.reduce(model, message),
    })
    return Object.assign(fold, {
      restore,
      init: (model: AppModel) => ({ model, commands: [restore] }),
    })
  },

  /** Narrows the application's union to Mirror's cases, by tag. */
  reduces: <M extends { readonly _tag: string }>(
    message: M,
  ): message is Extract<M, { readonly _tag: 'MirrorRestored' }> =>
    Object.hasOwn(mirrorMessageCases, message._tag),

  /**
   * Folds pre-init steps into the initial Model, in list order: stores first,
   * the URL last. Either order keeps URL > store > initial (a store bootstrap
   * only fills fields still at their initial value, while a URL `reduce` sets
   * its whole slice), but listing the URL last states the precedence. Among
   * store bootstraps sharing a field, the first one wins.
   *
   * Use this when the keys are already in hand at boot: Flags the server
   * embedded, a synchronous read, a test fixture. When the store can only be
   * read asynchronously, use the `restore` Command (`wiring.init`,
   * `fold.init`) instead: bootstrapping what the store holds needs the keys,
   * and `restore` is how they arrive.
   *
   * @example
   * ```ts
   * const init = (flags: { prefs: Encoded }, url: Url): Return => ({
   *   model: Mirror.bootstrap(
   *     initial,
   *     Prefs.bootstrap(flags.prefs),
   *     model => Filters.reduce(model, url),
   *   ),
   * })
   * ```
   */
  bootstrap: <AppModel>(model: AppModel, ...steps: ReadonlyArray<Bootstrap<AppModel>>): AppModel =>
    steps.reduce((next, step) => step(next), model),

  /** Keep a Model slice in the URL. */
  url: urlMirror,

  /**
   * URL mirrors plugged into `Runtime.makeApplication`: spread the result into
   * its config. `init` reads the starting URL into the Model the application's
   * `init` returns; `update` reads a `urlChanged` Message's URL into the Model
   * (each mirror's `urlChanged`, so an echo changes nothing) before the
   * application's `update` sees it, so a route handler finds the slices
   * already read. `routing` is the application's own, passed through.
   *
   * @example
   * ```ts
   * Runtime.makeApplication({
   *   Model, view, subscriptions, container,
   *   ...Mirror.routing({
   *     mirrors: [Filters],
   *     urlChanged: 'ChangedUrl',
   *     init,
   *     update,
   *     routing: {
   *       onUrlRequest: request => Message.ClickedLink({ request }),
   *       onUrlChange: url => Message.ChangedUrl({ url }),
   *     },
   *   }),
   * })
   * ```
   */
  routing: <
    AppModel,
    Message extends { readonly _tag: string },
    const Tag extends Message['_tag'],
    Args extends ReadonlyArray<unknown>,
    InitReturn extends { readonly model: AppModel },
    UpdateReturn extends { readonly model: AppModel },
  >(
    config: MirrorRoutingConfig<AppModel, Message, Tag, Args, InitReturn, UpdateReturn>,
  ): MirrorRouting<AppModel, Message, Args, InitReturn, UpdateReturn> => {
    const read = (model: AppModel, url: Url): AppModel =>
      config.mirrors.reduce((next, mirror) => mirror.reduce(next, url), model)
    const changed = (model: AppModel, url: Url): AppModel =>
      config.mirrors.reduce((next, mirror) => mirror.urlChanged(next, url), model)
    const isUrlChanged = (message: Message): message is Message & UrlChangedMessage<Tag> =>
      // tag-check: open — `Tag` is the application's URL variant, generic here
      message._tag === config.urlChanged
    return {
      init: (...args) => {
        const started = config.init(...args)
        return { ...started, model: read(started.model, args[args.length - 1] as Url) }
      },
      update: (model, message) =>
        config.update(isUrlChanged(message) ? changed(model, message.url) : model, message),
      routing: config.routing,
    }
  },

  /**
   * A slice kept in Effect's `KeyValueStore` under `key`, as one scoped,
   * versioned JSON document: written when it changes, read back by the
   * `restore` Command whose `MirrorRestored` `reduce` applies.
   */
  kv: <S extends Slice, Name extends string = string>(
    app: MirrorApp<SliceRoot<S>>,
    config: KvMirrorConfig<S, Name>,
  ): KvMirror<SliceRoot<S>, SliceValue<S>, Name> => {
    const { mirror } = make(
      app,
      'kv',
      MirrorStore.kv({
        key: config.key,
        ...(config.scope === undefined ? {} : { scope: config.scope }),
      }),
      { ...config, name: config.name ?? config.key },
      config.throttle ?? '250 millis',
      // One runtime builds one KeyValueStore: the session is that service.
      Option.some(Effect.service(KeyValueStore.KeyValueStore)),
    )
    const reduce = (model: SliceRoot<S>, message: MirrorRestored) =>
      message.name === mirror.name ? mirror.restoreKeys(model, message.keys) : model
    return {
      ...mirror,
      kind: 'kv',
      reduce,
      wiring: () => ({
        key: `mirror:${mirror.name}`,
        handles: ['MirrorRestored'],
        shared: ['MirrorRestored'],
        // Another mirror's restore is not this one's: `None` lets the next mirror take it.
        route: (model, message) => {
          if (message._tag !== 'MirrorRestored' || message.name !== mirror.name)
            return Option.none()
          return Option.some({ model: reduce(model, message) })
        },
        init: model => ({ model, commands: [mirror.restore] }),
        subscriptions: brandEntries(mirror.subscriptions),
        contract: mirror.contract,
      }),
    }
  },

  /** Keep a Model slice in a cookie. */
  cookie: cookieMirror,

  /** The kernel form: a slice kept in any `MirrorStore`, read back with `fromKeys` or `restoreKeys`, bootstrapped with `bootstrap`. */
  make: <S extends Slice, R, Name extends string = string>(
    app: MirrorApp<SliceRoot<S>>,
    store: MirrorStore<R>,
    config: MirrorConfig<S, Name>,
  ): Mirror<SliceRoot<S>, SliceValue<S>, R, Name> =>
    make(app, 'memory', store, config, config.throttle ?? 0, Option.some(Effect.succeed(store)))
      .mirror,
}
