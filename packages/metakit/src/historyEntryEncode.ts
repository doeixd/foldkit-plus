/**
 * How a history writes a state, a write and one entry as JSON. Every kind of
 * history (`historyEncode.ts`) and a journal write them with these.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { isEffectDecimal, isEffectOption, isEffectRedacted } from './effectValue.js'
import { type Hashable } from './hash.js'
import { readerOf } from './loweredTable.js'
import { isClientArm } from './machineTypes.js'
import { SECRET_STAND_IN } from './redactedStandIn.js'
import { holdInterp, livePlanOf } from './transitionObservePlan.js'
import { decodeWire, isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { escapeWireValue, MAX_WIRE_DEPTH, setOwnSafe } from './historyEscape.js'
import { writeValueAst } from './historyFlow.js'
import { getMachineCodecs } from './historySchema.js'
import { writtenBy } from './historyHidden.js'
import { getWriteValueCodec } from './historyRedact.js'
import {
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type HistoryMode,
  type Outcome,
  type Pins,
  type RecordedEntry,
  type RejectedOutcome,
} from './historyTypes.js'
import { stateCodecOf } from './historyValueCodec.js'

const isAtomicBuiltin = (value: object): boolean =>
  value instanceof Date || value instanceof URL || isEffectDecimal(value)

/**
 * `value` made again with a stand-in for each secret, whose content no write of a
 * history keeps; cycle-safe and bounded in depth. A record that spells the
 * marker is data, and stays as it is.
 */
export const withoutContent = (
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (isEffectRedacted(value)) return SECRET_STAND_IN
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw new Error(`non-JSON value (${typeof value}) cannot be wire-encoded`)
  }
  if (value === null || typeof value !== 'object' || isAtomicBuiltin(value)) return value
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum nesting depth')
  if (ancestors.has(value)) throw new Error('cyclic value is not supported')
  ancestors.add(value)
  const recur = (v: unknown) => withoutContent(v, depth + 1, ancestors)
  try {
    if (isEffectOption(value)) return Option.map(value, recur)
    if (Array.isArray(value)) {
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) out.push(recur(value[i]))
      return out
    }
    if (value instanceof Map)
      return new Map(Array.from(value.entries(), ([k, v]) => [recur(k), recur(v)]))
    if (value instanceof Set) return new Set(Array.from(value, recur))
    const reader = readerOf(value)
    if (reader !== undefined) {
      // cast: `readerOf` returns a `TableReader` only for vouched `KeyedTable` / `Keyed` instances
      return reader.rebuild(value as never, reader.rows(value as never).map(recur))
    }
    if (isPlainRecord(value)) {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(value)) setOwnSafe(out, k, recur(value[k]))
      return out
    }
    const keys = Object.keys(value)
    if (keys.length === 0) return value
    let changed = false
    const out = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
    for (const k of keys) {
      const orig = (value as Record<string, unknown>)[k]
      const next = recur(orig)
      changed ||= !Object.is(next, orig)
      setOwnSafe(out, k, next)
    }
    return changed ? out : value
  } finally {
    ancestors.delete(value)
  }
}

/** Encode an optional text, as pins and a rejected command hold one. */
export const encodeOptionString = (opt: Option.Option<string>): Hashable =>
  Option.match(opt, {
    onNone: () => ({ _tag: 'None' }),
    onSome: value => ({ _tag: 'Some', value }),
  })

/** Encode a history's pins. */
export const encodePins = (pins: Pins): Hashable => ({
  stateSchema: pins.stateSchema,
  arms: Object.fromEntries(Object.entries(pins.arms).map(([k, v]) => [k, encodeOptionString(v)])),
  foreign: Object.fromEntries(
    Object.entries(pins.foreign).map(([k, v]) => [k, encodeOptionString(v)]),
  ),
})

/** What a write puts at a place of `targetAst`, as JSON; it throws on a value the place does not take. */
export const encodeWriteTargetValue = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
): Hashable => {
  if (targetAst === undefined) throw new Error('write place has no schema')
  const decoded = decodeWire(raw)
  const plan = livePlanOf(Schema.make(targetAst))
  const runtime = plan !== undefined ? holdInterp(decoded, plan) : decoded
  return Result.getOrThrowWith(
    // Whoever applies the write leaves its secret absent, so the codec that does says whether it may be.
    writtenBy(getWriteValueCodec(targetAst, 'absent'), runtime),
    detail => new Error(detail),
  ) as Hashable
}

export const encodeWriteWire = (stateAst: SchemaAST.AST, w: ObservedWrite): Hashable =>
  'value' in w
    ? ({
        ...w,
        value: encodeWriteTargetValue(writeValueAst(stateAst, w), w.value),
      } as unknown as Hashable)
    : (w as unknown as Hashable)

/** `value` as `codec` writes it, or the error `refused` makes of why it does not. */
const jsonBy = (
  codec: Schema.Codec<unknown, unknown>,
  value: unknown,
  refused: (why: string) => ConstructorParameters<typeof HistoryEncodeError>[0],
): Effect.Effect<Hashable, HistoryEncodeError> =>
  Effect.fromResult(
    // cast: a codec of a history writes JSON
    Result.mapBoth(writtenBy(codec, value), {
      onFailure: why => new HistoryEncodeError(refused(why)),
      onSuccess: json => json as Hashable,
    }),
  )

/** Encode a state of `schema`, as a history's start holds it. */
export const encodeState = (
  schema: Schema.Top,
  state: unknown,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.flatMap(Effect.fromResult(stateCodecOf(schema)), codec =>
    jsonBy(codec, state, detail => ({ phase: 'schema', detail: `start: ${detail}` })),
  )

/** The encoders of an entry's parts, for a history of `machine` in `mode`: every kind of history and a journal write an entry with these. */
export const entryEncoders = <M extends AnyMachine>(machine: M, mode: HistoryMode) =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const stateAst = machine.stateSchema.ast

    const lookupArm = (armTag: string, idx: number) =>
      Object.hasOwn(machine.transitions, armTag)
        ? Effect.fromResult(codecs.armCodec(armTag))
        : Effect.fail(
            new HistoryEncodeError({
              phase: 'schema',
              entry: idx,
              detail: `unknown arm "${armTag}"`,
            }),
          )

    const encodeSent = (
      cmd: { readonly arm: string; readonly input: unknown; readonly supplied: unknown },
      idx: number,
    ) =>
      Effect.gen(function* () {
        const ac = yield* lookupArm(cmd.arm, idx)
        if (mode === 'client' && !isClientArm(machine.transitions[cmd.arm])) {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: `client-mode history cannot send non-client arm "${cmd.arm}"`,
          })
        }
        const part = (name: 'input' | 'supplied') =>
          jsonBy(ac[name], cmd[name], why => ({
            phase: 'schema',
            entry: idx,
            detail: `command ${name}: ${why}`,
          }))
        return {
          _tag: 'Sent',
          arm: cmd.arm,
          input: yield* part('input'),
          supplied: yield* part('supplied'),
        } as Hashable
      })

    const encodeEmittedList = (
      armTag: Option.Option<string>,
      list: ReadonlyArray<unknown>,
      idx: number,
    ): Effect.Effect<ReadonlyArray<Hashable>, HistoryEncodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        if (Option.isSome(armTag)) {
          const ac = yield* lookupArm(armTag.value, idx)
          const rawArm = machine.transitions[armTag.value] as Transition<
            unknown,
            unknown,
            unknown,
            unknown
          >
          if (rawArm.emits.length === 0 && list.length > 0) {
            return yield* new HistoryEncodeError({
              phase: 'schema',
              entry: idx,
              detail: `arm "${armTag.value}" declares no emits`,
            })
          }
          if (Option.isSome(ac.emitted)) {
            const codec = ac.emitted.value
            return yield* Effect.forEach(list, record =>
              jsonBy(codec, record, why => ({
                phase: 'schema',
                entry: idx,
                detail: `emitted record: ${why}`,
              })),
            )
          }
        }
        try {
          return list.map(e => escapeWireValue(e) as Hashable)
        } catch (err) {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: err instanceof Error ? err.message : 'emitted value is not wire-encodable',
          })
        }
      })

    const encodeOutcome = (
      outcome: Outcome<M> | RejectedOutcome,
      armTag: Option.Option<string>,
      idx: number,
    ): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        if (outcome._tag === 'Refused') {
          return { _tag: 'Refused', why: outcome.why as unknown as Hashable }
        }
        const emittedWire = yield* encodeEmittedList(armTag, outcome.emitted, idx)
        let writesWire: ReadonlyArray<Hashable>
        try {
          writesWire = outcome.writes.map(w => encodeWriteWire(stateAst, w))
        } catch (err) {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: err instanceof Error ? err.message : 'write value does not match schema',
          })
        }
        return {
          _tag: 'Admitted',
          writes: writesWire,
          emitted: emittedWire,
        }
      })

    const encodeRecorded = (
      e: RecordedEntry<M>,
      idx: number,
    ): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        let command: Hashable
        let armTag: Option.Option<string>
        switch (e.command._tag) {
          case 'Sent':
            command = yield* encodeSent(e.command, idx)
            armTag = Option.some(e.command.arm)
            break
          case 'Rejected':
            command = { _tag: 'Rejected', arm: encodeOptionString(e.command.arm) } as Hashable
            armTag = e.command.arm
            break
          default:
            return e.command satisfies never
        }
        return { command, outcome: yield* encodeOutcome(e.outcome, armTag, idx) }
      })

    return { encodeEmittedList, encodeSent, encodeOutcome, encodeRecorded }
  })

/** Encode one entry of a `Recorded` history of `machine`, the entry at `index` of its list. */
export const encodeRecordedEntry = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  entry: RecordedEntry<M>,
  index: number,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.flatMap(entryEncoders(machine, mode), encoders => encoders.encodeRecorded(entry, index))
