/**
 * The state a segment gives: its start decoded, and the writes of its
 * admitted entries applied in order. Decoding gives a secret's place its
 * absent form, so no state here holds one. The applier is a parameter, so a
 * page that only replays a journal loads no evaluator.
 */
import { Effect, Match, Option, Result, type Schema, type SchemaAST } from 'effect'
import { isValidWritePlace } from './historyFlow.js'
import type { HistorySchemaError } from './historyTypes.js'
import { decodeState, decodeWriteWire } from './historyValueCodec.js'
import type { LogData } from './journalData.js'
import { JournalFoldError, type JournalSegment } from './journalTypes.js'
import type { ObservedPlan } from './loweredObservedTable.js'
import { stopStringPathAtRedacted } from './redactedFlow.js'
import { REDACTED_MARKER } from './redactedMarker.js'
import { observedPlanOf } from './transitionObservePlan.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/** The state of a Schema a journal holds. */
export type StateSchema<S> = Schema.Codec<S, unknown, unknown, unknown>

/** What puts writes onto a state. */
export type Applier = <S>(
  state: S,
  writes: ReadonlyArray<ObservedWrite>,
  options: { readonly plan: ObservedPlan | undefined },
) => S

type WriteFailure = Pick<JournalFoldError, 'reason' | 'at'>

/** A secret written whole at a key that may be left out: what is stored is that key left out. */
const withoutSecret = (write: ObservedWrite): ObservedWrite => {
  if (!('value' in write) || write.value !== REDACTED_MARKER) return write
  if (write.kind === 'path') return { kind: 'delete', path: write.path }
  return write.kind === 'keyed-field'
    ? { kind: 'keyed-field-delete', path: write.path, key: write.key, field: write.field }
    : write
}

/** `raw`, the writes of an entry or an install, as they are applied to a state of `ast`. */
export const decodeWrites = (
  ast: SchemaAST.AST,
  raw: ReadonlyArray<LogData>,
): Result.Result<ReadonlyArray<ObservedWrite>, WriteFailure> => {
  const out: Array<ObservedWrite> = []
  for (const each of raw) {
    // cast: a segment's writes are encoded `ObservedWrite`s, held to that shape where they were made or restored
    const write = each as unknown as ObservedWrite
    const decoded = isValidWritePlace(ast, write) ? decodeWriteWire(ast, write) : undefined
    if (decoded === undefined || Result.isFailure(decoded)) {
      return Result.fail({
        reason: 'invalid-write',
        at: stopStringPathAtRedacted(ast, write.path),
      })
    }
    out.push(withoutSecret(decoded.success))
  }
  return Result.succeed(out)
}

/** `state` with the stored writes `raw` applied. */
export const applyStored = <S>(
  schema: StateSchema<S>,
  state: S,
  raw: ReadonlyArray<LogData>,
  apply: Applier,
): Result.Result<S, WriteFailure> => {
  if (raw.length === 0) return Result.succeed(state)
  const writes = decodeWrites(schema.ast, raw)
  if (Result.isFailure(writes)) return Result.fail(writes.failure)
  try {
    return Result.succeed(apply(state, writes.success, { plan: observedPlanOf(schema) }))
  } catch {
    const at = stopStringPathAtRedacted(schema.ast, writes.success[0]!.path)
    return Result.fail({ reason: 'write-failed', at })
  }
}

/** The state `segment` starts from: its Schema's own check decodes it. */
export const startOf = <S>(
  segment: JournalSegment,
  schema: StateSchema<S>,
): Effect.Effect<S, JournalFoldError | HistorySchemaError> =>
  decodeState(schema, segment.start).pipe(
    Effect.catchTag('HistoryDecodeError', () =>
      Effect.fail(
        new JournalFoldError({
          segmentIndex: segment.index,
          entry: Option.none(),
          reason: 'start-refused',
          at: [],
        }),
      ),
    ),
  )

/** `state`, the one before entry `at` of `segment`, after it. A refused or rejected entry leaves it as it was. */
export const afterEntry = <S>(
  segment: JournalSegment,
  schema: StateSchema<S>,
  state: S,
  at: number,
  apply: Applier,
): Result.Result<S, JournalFoldError> => {
  const { outcome } = segment.entries[at]!
  return Match.valueTags(outcome, {
    Refused: () => Result.succeed(state),
    Admitted: ({ writes }) =>
      Result.mapError(
        applyStored(schema, state, writes, apply),
        failure =>
          new JournalFoldError({ segmentIndex: segment.index, entry: Option.some(at), ...failure }),
      ),
  })
}

/** The state `segment` gives after its first `count` entries, or after them all. */
export const foldSegment = <S>(
  segment: JournalSegment,
  schema: StateSchema<S>,
  apply: Applier,
  count: number = segment.entries.length,
): Effect.Effect<S, JournalFoldError | HistorySchemaError> =>
  Effect.flatMap(startOf(segment, schema), start => {
    let state = start
    for (let at = 0; at < count; at++) {
      const next = afterEntry(segment, schema, state, at, apply)
      if (Result.isFailure(next)) return Effect.fail(next.failure)
      state = next.success
    }
    return Effect.succeed(state)
  })
