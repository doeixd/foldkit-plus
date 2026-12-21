/** History JSON encoding (`encode`, `encodeValue`) and `metakit/history@1` hashing. */
import { BigDecimal, Effect, Match, Option, Redacted, Schema, SchemaAST } from 'effect'
import { digest, type Digest, type Hashable, type Unhashable } from './hash.js'
import { encodeNonFinite, WIRE_ESCAPE_ID, WIRE_UNDEFINED } from './loweredObservedTable.js'
import { readerOf } from './loweredTable.js'
import { isClientArm } from './machineTypes.js'
import { collectRedactedPaths } from './redactedFlow.js'
import { REDACTED_MARKER } from './redactedMarker.js'
import { holdInterp, observedPlanOf } from './transitionObservePlan.js'
import { decodeWire, isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { MAX_WIRE_DEPTH, setOwnSafe } from './historyEscape.js'
import { astAtWritePath, validateGeneratedMeta, writeValueAst } from './historyFlow.js'
import { snapshotEncodeInput } from './historyRedactedMarkers.js'
import {
  encodeExprCore,
  getMachineCodecs,
  getWriteValueCodec,
  postRedactedPaths,
} from './historySchema.js'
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
  type Outcome,
  type Pins,
  type RecordedData,
  type RejectedOutcome,
  type Verified,
  type Witness,
  type WitnessData,
} from './historyTypes.js'

export { astAtWritePath, writeValueAst }

const isAtomicBuiltin = (value: object): boolean =>
  value instanceof Date || value instanceof URL || BigDecimal.isBigDecimal(value)

/** Cycle-safe, depth-bounded sanitization replacing live `Redacted` with `REDACTED_MARKER`. */
export const sanitizeValue = (
  value: unknown,
  options: { readonly preserveOption: boolean; readonly rejectNonPlain?: boolean },
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (Redacted.isRedacted(value)) return REDACTED_MARKER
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
    if (Option.isOption(value)) {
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

const encodeOptionString = (opt: Option.Option<string>): Hashable =>
  Option.match(opt, {
    onNone: () => ({ _tag: 'None' }),
    onSome: value => ({ _tag: 'Some', value }),
  })

const encodePins = (pins: Pins): Hashable => ({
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

/** Encode a history into its canonical JSON-ready wire object. */
export const encodeValue = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const snap = yield* Effect.fromResult(snapshotEncodeInput<M>(history))
    const mode = snap.mode
    const startVal = snap.start

    const encodeState = Schema.encodeSync(codecs.stateCodec)
    let startWire: Hashable
    try {
      startWire = encodeState(startVal) as Hashable
    } catch {
      return yield* new HistoryEncodeError({
        phase: 'schema',
        detail: 'start does not match the state schema',
      })
    }
    const stateAst = machine.stateSchema.ast
    const stateRedacted = collectRedactedPaths(SchemaAST.toType(stateAst), [])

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
        } catch {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: 'command does not match arm schema',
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
            } catch {
              return yield* new HistoryEncodeError({
                phase: 'schema',
                entry: idx,
                detail: 'emitted record does not match arm schema',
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

    return yield* Match.valueTags(snap, {
      Recorded: (h: RecordedData<M>) =>
        Effect.gen(function* () {
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            let command: Hashable
            let armTag: Option.Option<string>
            switch (e.command._tag) {
              case 'Sent':
                command = yield* encodeSent(e.command, i)
                armTag = Option.some(e.command.arm)
                break
              case 'Rejected':
                command = { _tag: 'Rejected', arm: encodeOptionString(e.command.arm) } as Hashable
                armTag = e.command.arm
                break
              default:
                return e.command satisfies never
            }
            const outcome = yield* encodeOutcome(e.outcome, armTag, i)
            entries.push({ command, outcome })
          }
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
            switch (e.command._tag) {
              case 'Sent':
                command = yield* encodeSent(e.command, i)
                armTag = Option.some(e.command.arm)
                break
              case 'Raw':
                try {
                  const msgWire = sanitizeValue(e.command.message, {
                    preserveOption: false,
                    rejectNonPlain: true,
                  }) as Hashable
                  const supWire =
                    e.command.supplied === undefined
                      ? undefined
                      : (sanitizeValue(e.command.supplied, {
                          preserveOption: false,
                          rejectNonPlain: true,
                        }) as Hashable)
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
                break
              default:
                return e.command satisfies never
            }
            const expect: Hashable = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(encodeOutcome(outcome, armTag, i), o => ({ _tag: 'Exact', outcome: o })),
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
                        value: yield* encodeEmittedList(armTag, emitted.value, i),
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
