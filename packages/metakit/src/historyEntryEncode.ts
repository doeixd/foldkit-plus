/**
 * How a history writes a state, a write and one entry as JSON. Every kind of
 * history (`historyEncode.ts`) and a journal write them with these.
 */
import { Effect, Option, Schema, SchemaAST } from 'effect'
import { isEffectDecimal, isEffectOption, isEffectRedacted } from './effectValue.js'
import { type Hashable } from './hash.js'
import { encodeNonFinite, WIRE_ESCAPE_ID, WIRE_UNDEFINED } from './loweredObservedTable.js'
import { readerOf } from './loweredTable.js'
import { isClientArm } from './machineTypes.js'
import { REDACTED_MARKER } from './redactedMarker.js'
import { holdInterp, observedPlanOf } from './transitionObservePlan.js'
import { decodeWire, isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { MAX_WIRE_DEPTH, setOwnSafe } from './historyEscape.js'
import { writeValueAst } from './historyFlow.js'
import { getMachineCodecs } from './historySchema.js'
import { notHiddenIn } from './historySecretsWritten.js'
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
import { getWriteValueCodec, stateCodecOf } from './historyValueCodec.js'

const isAtomicBuiltin = (value: object): boolean =>
  value instanceof Date || value instanceof URL || isEffectDecimal(value)

/** Cycle-safe, depth-bounded sanitization replacing live `Redacted` with `REDACTED_MARKER`. */
export const sanitizeValue = (
  value: unknown,
  options: { readonly preserveOption: boolean; readonly rejectNonPlain?: boolean },
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (isEffectRedacted(value)) return REDACTED_MARKER
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw new Error(`non-JSON value (${typeof value}) cannot be wire-encoded`)
  }
  if (options.rejectNonPlain) {
    if (value === undefined) return WIRE_UNDEFINED
    if (typeof value === 'number') return encodeNonFinite(value) ?? value
    if (typeof value === 'object' && value !== null && isAtomicBuiltin(value)) {
      throw new Error('non-plain object cannot be wire-encoded')
    }
  }
  if (value === null || typeof value !== 'object' || isAtomicBuiltin(value)) return value
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum nesting depth')
  if (ancestors.has(value)) throw new Error('cyclic value is not supported')
  ancestors.add(value)
  const recur = (v: unknown) => sanitizeValue(v, options, depth + 1, ancestors)
  try {
    if (isEffectOption(value)) {
      if (options.preserveOption)
        return Option.isNone(value) ? value : Option.some(recur(value.value))
      return Option.match(value, {
        onNone: () => ({ _tag: 'None' as const }),
        onSome: inner => ({ _tag: 'Some' as const, value: recur(inner) }),
      })
    }
    if (Array.isArray(value)) {
      if (options.rejectNonPlain && Object.getPrototypeOf(value) !== Array.prototype) {
        throw new Error('non-plain array cannot be wire-encoded')
      }
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) out.push(recur(value[i]))
      return out
    }
    if (!options.rejectNonPlain) {
      if (value instanceof Map)
        return new Map(Array.from(value.entries(), ([k, v]) => [recur(k), recur(v)]))
      if (value instanceof Set) return new Set(Array.from(value, recur))
      const reader = readerOf(value)
      if (reader !== undefined) {
        // cast: `readerOf` returns a `TableReader` only for vouched `KeyedTable` / `Keyed` instances
        return reader.rebuild(value as never, reader.rows(value as never).map(recur))
      }
    }
    if (isPlainRecord(value)) {
      const out: Record<string, unknown> = {}
      let hasMetakitId = false
      for (const k of Object.keys(value)) {
        const v = value[k]
        if (k === '_id' && typeof v === 'string' && v.startsWith('metakit/')) hasMetakitId = true
        setOwnSafe(out, k, recur(v))
      }
      return options.rejectNonPlain && hasMetakitId ? { _id: WIRE_ESCAPE_ID, value: out } : out
    }
    if (options.rejectNonPlain) {
      throw new Error('non-plain object cannot be wire-encoded')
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

/** Replace live `Redacted` values and normalize `Option` wrappers into wire form. */
export const sanitizeObservedWrites = (
  _stateAst: SchemaAST.AST,
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<ObservedWrite> => {
  const out: Array<ObservedWrite> = []
  for (let i = 0; i < writes.length; i++) {
    const w = writes[i]!
    out.push('value' in w ? { ...w, value: sanitizeValue(w.value, { preserveOption: false }) } : w)
  }
  return out
}

const encodeWriteTargetValue = (targetAst: SchemaAST.AST | undefined, raw: unknown): Hashable => {
  if (targetAst === undefined) {
    return sanitizeValue(raw, { preserveOption: false, rejectNonPlain: true }) as Hashable
  }
  const decoded = decodeWire(raw)
  const plan = observedPlanOf(Schema.make(targetAst))
  const runtime = plan !== undefined ? holdInterp(decoded, plan) : decoded
  return Schema.encodeSync(getWriteValueCodec(targetAst))(runtime) as Hashable
}

export const encodeWriteWire = (stateAst: SchemaAST.AST, w: ObservedWrite): Hashable =>
  'value' in w
    ? ({
        ...w,
        value: encodeWriteTargetValue(writeValueAst(stateAst, w), w.value),
      } as unknown as Hashable)
    : (w as unknown as Hashable)

/** Why an encode was refused: the place of a secret it would have shown, or else `otherwise`. */
const refusedFor = (error: unknown, otherwise: string): string =>
  Option.getOrElse(notHiddenIn(error), () => otherwise)

/** Encode a state of `schema`, as a history's start holds it. */
export const encodeState = (
  schema: Schema.Top,
  state: unknown,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.flatMap(Effect.fromResult(stateCodecOf(schema)), codec => {
    try {
      return Effect.succeed(Schema.encodeSync(codec)(state) as Hashable)
    } catch (error) {
      return Effect.fail(
        new HistoryEncodeError({
          phase: 'schema',
          detail: refusedFor(error, 'start does not match the state schema'),
        }),
      )
    }
  })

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
        try {
          return {
            _tag: 'Sent',
            arm: cmd.arm,
            input: Schema.encodeSync(ac.input)(cmd.input) as Hashable,
            supplied: Schema.encodeSync(ac.supplied)(cmd.supplied) as Hashable,
          } as Hashable
        } catch (error) {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: refusedFor(error, 'command does not match arm schema'),
          })
        }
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
            const enc = Schema.encodeSync(ac.emitted.value)
            try {
              return list.map(e => enc(e) as Hashable)
            } catch (error) {
              return yield* new HistoryEncodeError({
                phase: 'schema',
                entry: idx,
                detail: refusedFor(error, 'emitted record does not match arm schema'),
              })
            }
          }
        }
        try {
          return list.map(
            e => sanitizeValue(e, { preserveOption: false, rejectNonPlain: true }) as Hashable,
          )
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
