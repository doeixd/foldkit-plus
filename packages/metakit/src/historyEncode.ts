/** History JSON encoding (`encode`, `encodeValue`) and `metakit/history@1` hashing. */
import { Effect, Match, Option, SchemaAST } from 'effect'
import { digest, type Digest, type Hashable, type Unhashable } from './hash.js'
import { collectRedactedPaths } from './redactedFlow.js'
import { encodeOptionString, encodePins, encodeState, entryEncoders } from './historyEntryEncode.js'
import { escapeWireValue, notSaidIn } from './historyEscape.js'
import { validateGeneratedMeta } from './historyFlow.js'
import { rawTag } from './historyRawArm.js'
import { snapshotEncodeInput } from './historyRedactedMarkers.js'
import { encodeExprCore, getMachineCodecs, postRedactedPaths } from './historySchema.js'
import {
  getVerifiedHash,
  HISTORY_DOMAIN,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type Authored,
  type AuthoredData,
  type Decoded,
  type Generated,
  type GeneratedData,
  type History,
  type RecordedData,
  type Verified,
  type Witness,
  type WitnessData,
} from './historyTypes.js'

/** Encode a history into its canonical JSON-ready wire object. */
export const encodeValue = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    yield* Effect.fromResult(getMachineCodecs(machine))
    const snap = yield* Effect.fromResult(snapshotEncodeInput<M>(history))
    const startWire = yield* encodeState(machine.stateSchema, snap.start)
    const stateRedacted = collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), [])
    const { encodeEmittedList, encodeSent, encodeOutcome, encodeRecorded } = yield* entryEncoders(
      machine,
      snap.mode,
    )

    const wire = yield* Match.valueTags(snap, {
      Recorded: (h: RecordedData<M>) =>
        Effect.gen(function* () {
          const entries = yield* Effect.forEach(h.entries, encodeRecorded)
          return {
            _tag: 'Recorded',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            previous: encodeOptionString(h.previous),
            start: startWire,
            entries,
          } as Hashable
        }),
      Authored: (h: AuthoredData<M>) =>
        Effect.gen(function* () {
          const invariants = yield* Effect.forEach(h.invariants, inv =>
            encodeExprCore(inv, stateRedacted),
          )
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            let command: Hashable
            let armTag: Option.Option<string>
            // The predicates of a raw command are of any input; what its step emits is of the arm it reaches.
            let emitTag: Option.Option<string>
            switch (e.command._tag) {
              case 'Sent':
                command = yield* encodeSent(e.command, i)
                armTag = Option.some(e.command.arm)
                emitTag = armTag
                break
              case 'Raw':
                try {
                  const msgWire = escapeWireValue(e.command.message) as Hashable
                  const supWire =
                    e.command.supplied === undefined
                      ? undefined
                      : (escapeWireValue(e.command.supplied) as Hashable)
                  command = {
                    _tag: 'Raw',
                    message: msgWire,
                    ...(supWire === undefined ? {} : { supplied: supWire }),
                  } as Hashable
                } catch (err) {
                  return yield* new HistoryEncodeError({
                    phase: 'schema',
                    entry: i,
                    detail:
                      err instanceof Error ? err.message : 'raw command is not wire-encodable',
                  })
                }
                armTag = Option.none()
                emitTag = rawTag(machine, h.mode, e.command)
                break
              default:
                return e.command satisfies never
            }
            const expect: Hashable = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(encodeOutcome(outcome, emitTag, i), o => ({
                  _tag: 'Exact',
                  outcome: o,
                })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const postRed = postRedactedPaths(machine, armTag)
                  const encPreds = yield* Effect.forEach(predicates, p =>
                    encodeExprCore(p, postRed, i),
                  )
                  const encEmitted: Hashable = Option.isNone(emitted)
                    ? { _tag: 'None' }
                    : {
                        _tag: 'Some',
                        value: yield* encodeEmittedList(emitTag, emitted.value, i),
                      }
                  return { _tag: 'Admitted', predicates: encPreds, emitted: encEmitted } as Hashable
                }),
              Refused: ({ pattern }) =>
                Effect.succeed<Hashable>({
                  _tag: 'Refused',
                  pattern: pattern as unknown as Hashable,
                }),
            })
            entries.push({ command, expect })
          }
          return {
            _tag: 'Authored',
            format: h.format,
            mode: h.mode,
            start: startWire,
            invariants,
            entries,
          } as Hashable
        }),
      Generated: (h: GeneratedData<M>) =>
        Effect.gen(function* () {
          yield* Effect.fromResult(validateGeneratedMeta(h))
          const entries = yield* Effect.forEach(h.entries, (e, i) =>
            Effect.all({
              command: encodeSent(e.command, i),
              outcome: encodeOutcome(e.outcome, Option.some(e.command.arm), i),
            }),
          )
          return {
            _tag: 'Generated',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            seed: h.seed,
            bounds: h.bounds,
            assumptions: h.assumptions,
            start: startWire,
            entries,
          } as Hashable
        }),
      Witness: (h: WitnessData<M>) =>
        Effect.gen(function* () {
          if (h.entries.length === 0) {
            return yield* new HistoryEncodeError({
              phase: 'schema',
              detail: 'Witness history must have at least one entry',
            })
          }
          const claim: Hashable = yield* Match.valueTags(h.claim, {
            StateInvariant: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Ensures: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Predicate: ({ expr }) =>
              Effect.map(encodeExprCore(expr, stateRedacted), encoded => ({
                _tag: 'Predicate',
                expr: encoded,
              })),
          })
          const entries = yield* Effect.forEach(h.entries, (e, i) =>
            Effect.all({
              command: encodeSent(e.command, i),
              outcome: encodeOutcome(e.outcome, Option.some(e.command.arm), i),
            }),
          )
          return {
            _tag: 'Witness',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            claim,
            reached: h.reached,
            start: startWire,
            entries,
          } as Hashable
        }),
    })
    const unsaid = notSaidIn(snap.format, [wire])
    if (Option.isSome(unsaid)) {
      return yield* new HistoryEncodeError({ phase: 'schema', detail: unsaid.value })
    }
    return wire
  })

/** Encode a history to a JSON string. */
export const encode = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.flatMap(encodeValue(machine, history), wire => {
    try {
      const json = JSON.stringify(wire, undefined, options?.space)
      if (typeof json !== 'string') {
        return Effect.fail(
          new HistoryEncodeError({ phase: 'schema', detail: 'history is not JSON-serializable' }),
        )
      }
      return Effect.succeed(json)
    } catch (err) {
      return Effect.fail(
        new HistoryEncodeError({
          phase: 'schema',
          detail: err instanceof Error ? err.message : 'history is not JSON-serializable',
        }),
      )
    }
  })

/** Internal: hash any history (including `Recorded`). */
export const hashAny = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> =>
  Effect.flatMap(encodeValue(machine, history), wire => digest(HISTORY_DOMAIN, wire))

/** Content hash (`metakit/history@1`) of a history or `Verified` certificate. Refuses `Recorded` and unverified objects. */
export const hash = <M extends AnyMachine>(
  machine: M,
  history: Authored<M> | Generated<M> | Witness<M> | Decoded<M> | Verified<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> => {
  const verifiedHash = getVerifiedHash(history)
  if (Option.isSome(verifiedHash)) return Effect.succeed(verifiedHash.value)
  if (!('_tag' in history) || history._tag === 'Recorded') {
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'hash',
        detail: 'Recorded histories and unverified certificates are not hashed publicly',
      }),
    )
  }
  return hashAny(machine, history)
}
