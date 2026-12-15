/**
 * `JournalStore` Effect service contract and fiber-safe in-memory Layer.
 *
 * Every mutation executes atomically under optimistic concurrency
 * (`expectedRevision`) with frozen snapshots and segments.
 */
import { Context, Effect, Layer, Match, Option, Ref } from 'effect'
import type { RetentionPolicy } from './journalRetention.js'
import {
  JournalConflictError,
  JournalNotFoundError,
  JournalStoreError,
  type CommitUpdate,
  type JournalSegment,
  type StreamId,
  type StreamSnapshot,
} from './journalTypes.js'

export type { CommitUpdate, StreamSnapshot }

/** Storage contract for persisted MetaKit journal streams. */
export interface JournalStoreService {
  /** Initialize a new stream with its initial segment, cached start state, and policy. */
  readonly create: (
    stream: StreamId,
    initial: JournalSegment,
    headState: unknown,
    policy: RetentionPolicy,
  ) => Effect.Effect<StreamSnapshot, JournalConflictError | JournalStoreError>

  /** Read the current stream metadata and retained segments. */
  readonly read: (
    stream: StreamId,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError>

  /**
   * Atomically apply `update`, checking `expectedRevision === current.headRevision`
   * and incrementing `entriesSinceCompact += update.appendedEntries`.
   */
  readonly commit: (
    stream: StreamId,
    expectedRevision: number,
    update: CommitUpdate,
  ) => Effect.Effect<
    StreamSnapshot,
    JournalNotFoundError | JournalConflictError | JournalStoreError
  >

  /**
   * Atomically drop segments strictly before `newFloorSegmentIndex`, advancing
   * `floorRevision` and resetting `entriesSinceCompact` to 0. Idempotent no-op
   * if the stream is already at or past `newFloorSegmentIndex`.
   */
  readonly truncateBefore: (
    stream: StreamId,
    newFloorSegmentIndex: number,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError>
}

/** Effect service tag for `JournalStoreService`. */
export class JournalStore extends Context.Service<JournalStore, JournalStoreService>()(
  '@doeixd/metakit/JournalStore',
) {}

const freezeSegment = (segment: JournalSegment): JournalSegment => Object.freeze({ ...segment })

/** Construct a fresh, fiber-safe in-memory `JournalStoreService` backed by an Effect `Ref`. */
export const makeMemoryStore: Effect.Effect<JournalStoreService> = Effect.map(
  Ref.make<ReadonlyMap<string, StreamSnapshot>>(new Map()),
  ref => ({
    create: (stream, initial, headState, policy) =>
      Effect.flatten(
        Ref.modify(
          ref,
          (
            map,
          ): readonly [
            Effect.Effect<StreamSnapshot, JournalConflictError>,
            ReadonlyMap<string, StreamSnapshot>,
          ] => {
            const existing = map.get(stream.name)
            if (existing !== undefined) {
              return [
                Effect.fail(
                  new JournalConflictError({
                    stream: stream.name,
                    expectedRevision: 0,
                    actualRevision: existing.headRevision,
                  }),
                ),
                map,
              ]
            }
            const frozenInitial = freezeSegment(initial)
            const snapshot: StreamSnapshot = Object.freeze({
              stream,
              policy,
              floorRevision: frozenInitial.baseRevision,
              headRevision: frozenInitial.endRevision,
              entriesSinceCompact: 0,
              segments: Object.freeze([frozenInitial]),
              headState: Option.some(headState),
            })
            const next = new Map(map)
            next.set(stream.name, snapshot)
            return [Effect.succeed(snapshot), next]
          },
        ),
      ),

    read: stream =>
      Effect.flatMap(Ref.get(ref), map => {
        const current = map.get(stream.name)
        return current === undefined
          ? Effect.fail(new JournalNotFoundError({ stream: stream.name }))
          : Effect.succeed(current)
      }),

    commit: (stream, expectedRevision, update) =>
      Effect.flatten(
        Ref.modify(
          ref,
          (
            map,
          ): readonly [
            Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalConflictError>,
            ReadonlyMap<string, StreamSnapshot>,
          ] => {
            const current = map.get(stream.name)
            if (current === undefined) {
              return [Effect.fail(new JournalNotFoundError({ stream: stream.name })), map]
            }
            if (current.headRevision !== expectedRevision) {
              return [
                Effect.fail(
                  new JournalConflictError({
                    stream: stream.name,
                    expectedRevision,
                    actualRevision: current.headRevision,
                  }),
                ),
                map,
              ]
            }
            const applied = Match.valueTags(update, {
              ExtendHead: ({ segment }) => {
                const frozen = freezeSegment(segment)
                const segments = [...current.segments.slice(0, -1), frozen]
                return { segments, headRevision: frozen.endRevision }
              },
              ExtendAndCheckpoint: ({ headSegment, checkpointSegment }) => {
                const frozenHead = freezeSegment(headSegment)
                const frozenCheckpoint = freezeSegment(checkpointSegment)
                const segments = [...current.segments.slice(0, -1), frozenHead, frozenCheckpoint]
                return { segments, headRevision: frozenCheckpoint.endRevision }
              },
              PushSegment: ({ segment }) => {
                const frozen = freezeSegment(segment)
                const segments = [...current.segments, frozen]
                return { segments, headRevision: frozen.endRevision }
              },
            })
            const snapshot: StreamSnapshot = Object.freeze({
              stream: current.stream,
              policy: current.policy,
              floorRevision: current.floorRevision,
              headRevision: applied.headRevision,
              entriesSinceCompact: current.entriesSinceCompact + update.appendedEntries,
              segments: Object.freeze(applied.segments),
              headState: Option.some(update.headState),
            })
            const next = new Map(map)
            next.set(stream.name, snapshot)
            return [Effect.succeed(snapshot), next]
          },
        ),
      ),

    truncateBefore: (stream, newFloorSegmentIndex) =>
      Effect.flatten(
        Ref.modify(
          ref,
          (
            map,
          ): readonly [
            Effect.Effect<StreamSnapshot, JournalNotFoundError>,
            ReadonlyMap<string, StreamSnapshot>,
          ] => {
            const current = map.get(stream.name)
            if (current === undefined) {
              return [Effect.fail(new JournalNotFoundError({ stream: stream.name })), map]
            }
            if (
              current.segments.length === 0 ||
              current.segments[0]!.index >= newFloorSegmentIndex
            ) {
              return [Effect.succeed(current), map]
            }
            let cutPos = current.segments.findIndex(seg => seg.index >= newFloorSegmentIndex)
            if (cutPos === -1) cutPos = current.segments.length - 1
            const retained = current.segments.slice(cutPos)
            const snapshot: StreamSnapshot = Object.freeze({
              stream: current.stream,
              policy: current.policy,
              floorRevision: retained[0]!.baseRevision,
              headRevision: current.headRevision,
              entriesSinceCompact: 0,
              segments: Object.freeze(retained),
              headState: current.headState,
            })
            const next = new Map(map)
            next.set(stream.name, snapshot)
            return [Effect.succeed(snapshot), next]
          },
        ),
      ),
  }),
)

/** In-process memory layer backed by an Effect `Ref` (zero I/O, fiber-safe). */
export const memoryStore: Layer.Layer<JournalStore> = Layer.effect(JournalStore, makeMemoryStore)
