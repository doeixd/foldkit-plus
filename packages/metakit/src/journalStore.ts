/**
 * `JournalStore`: where streams are kept, and an in-memory Layer of it.
 *
 * A store keeps a log's frozen segments and gives each state of a stream a
 * version of its own. Every change is one `commit`, applied whole or not at
 * all, against the version the operation read.
 */
import { Context, Effect, Layer, Option, Ref } from 'effect'
import { readLog } from './journalSegment.js'
import {
  JournalConflictError,
  JournalNotFoundError,
  JournalStoreError,
  stream,
  type JournalCommit,
  type JournalLog,
  type JournalLogError,
  type StreamId,
  type StreamSnapshot,
} from './journalTypes.js'

/** Storage contract for journal streams. */
export interface JournalStoreService {
  /** Put `log` in as a new stream. It fails where the stream exists. */
  readonly create: (
    log: JournalLog,
  ) => Effect.Effect<StreamSnapshot, JournalConflictError | JournalStoreError>

  /** The stream as it stands. */
  readonly read: (
    stream: StreamId,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError>

  /** Apply the whole of `change` where the stream is still at `version`, or nothing. `applyCommit` says what a change makes of a log. */
  readonly commit: (
    stream: StreamId,
    version: string,
    change: JournalCommit,
  ) => Effect.Effect<
    StreamSnapshot,
    JournalNotFoundError | JournalConflictError | JournalStoreError
  >
}

/** Effect service tag for `JournalStoreService`. */
export class JournalStore extends Context.Service<JournalStore, JournalStoreService>()(
  '@doeixd/metakit/JournalStore',
) {}

/** The log `store` holds for the stream `handle` names, read once. A handle is checked and read once too: its type stops no JavaScript caller. */
export const readStream = (
  store: JournalStoreService,
  handle: StreamId,
): Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError | JournalLogError> =>
  Effect.suspend(() => {
    const named = stream(handle.name)
    return Effect.flatMap(store.read(named), snapshot =>
      Effect.fromResult(readLog(named, snapshot)),
    )
  })

/** The log `change` makes of `log`: what every store's `commit` keeps. */
export const applyCommit = (log: JournalLog, change: JournalCommit): JournalLog => {
  const extended = Option.match(change.extended, {
    onNone: () => log.segments,
    onSome: segment => [...log.segments.slice(0, -1), segment],
  })
  const segments = [...extended, ...change.opened]
  return Object.freeze({
    stream: log.stream,
    policy: log.policy,
    segments: Object.freeze(
      Option.match(change.dropBefore, {
        onNone: () => segments,
        onSome: first => segments.filter(({ index }) => index >= first),
      }),
    ),
    entriesSinceCompact: change.entriesSinceCompact,
  })
}

interface Held {
  /** How many versions this store has given. */
  readonly given: bigint
  readonly streams: ReadonlyMap<string, StreamSnapshot>
}

const keep = (held: Held, log: JournalLog): readonly [StreamSnapshot, Held] => {
  const given = held.given + 1n
  const snapshot: StreamSnapshot = Object.freeze({
    stream: log.stream,
    policy: log.policy,
    segments: Object.freeze([...log.segments]),
    entriesSinceCompact: log.entriesSinceCompact,
    version: `${given}`,
  })
  return [snapshot, { given, streams: new Map(held.streams).set(log.stream.name, snapshot) }]
}

/** A fresh in-memory `JournalStoreService`. */
export const makeMemoryStore: Effect.Effect<JournalStoreService> = Effect.map(
  Ref.make<Held>({ given: 0n, streams: new Map() }),
  ref => {
    const change = <E>(
      stream: StreamId,
      next: (current: StreamSnapshot | undefined) => Effect.Effect<never, E> | JournalLog,
    ): Effect.Effect<StreamSnapshot, E> =>
      Effect.flatten(
        Ref.modify(ref, (held): readonly [Effect.Effect<StreamSnapshot, E>, Held] => {
          const log = next(held.streams.get(stream.name))
          if (Effect.isEffect(log)) return [log, held]
          const [snapshot, after] = keep(held, log)
          return [Effect.succeed(snapshot), after]
        }),
      )
    return {
      create: log =>
        change(log.stream, current =>
          current === undefined
            ? log
            : Effect.fail(
                new JournalConflictError({
                  stream: log.stream.name,
                  condition: { _tag: 'Exists' },
                }),
              ),
        ),
      read: stream =>
        Effect.flatMap(Ref.get(ref), ({ streams }) => {
          const current = streams.get(stream.name)
          return current === undefined
            ? Effect.fail(new JournalNotFoundError({ stream: stream.name }))
            : Effect.succeed(current)
        }),
      commit: (stream, version, update) =>
        change<JournalNotFoundError | JournalConflictError>(stream, current => {
          if (current === undefined) {
            return Effect.fail(new JournalNotFoundError({ stream: stream.name }))
          }
          return current.version === version
            ? applyCommit(current, update)
            : Effect.fail(
                new JournalConflictError({
                  stream: stream.name,
                  condition: { _tag: 'Version' },
                }),
              )
        }),
    }
  },
)

/** In-process memory layer backed by an Effect `Ref` (zero I/O, fiber-safe). */
export const memoryStore: Layer.Layer<JournalStore> = Layer.effect(JournalStore, makeMemoryStore)
