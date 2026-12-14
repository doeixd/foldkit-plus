/**
 * History JSON encoding (`encode`, `encodeValue`), decoding (`decode`), and
 * `metakit/history@1` content hashing (`hash`).
 */
import { Effect, Match, Option, Schema } from 'effect'
import { digest, type Digest, type Hashable, type Unhashable } from './hash.js'
import { isClientArm } from './machineTypes.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { isValidWritePlace } from './historyFlow.js'
import { escapeWireValue, unescapeWireValue } from './historyRedact.js'
import {
  decodeCorePostExpr,
  decodeCoreStateExpr,
  encodeExprCore,
  getMachineCodecs,
  validateJsonLimits,
} from './historySchema.js'
import {
  FORMAT,
  HISTORY_DOMAIN,
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type Authored,
  type AuthoredData,
  type DecodeOptions,
  type Decoded,
  type Expectation,
  type Generated,
  type GeneratedData,
  type History,
  type Outcome,
  type Pins,
  type RecordedData,
  type RejectedOutcome,
  type Verified,
  type Witness,
  type WitnessClaim,
  type WitnessData,
} from './historyTypes.js'
import type { WhyPattern } from './historyWire.js'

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

/** Encode a history into its canonical JSON-ready wire object. */
export const encodeValue = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const encodeState = Schema.encodeSync(codecs.stateCodec)
    const startWire = encodeState(history.start) as Hashable

    const encodeSent = (
      cmd: { readonly arm: string; readonly input: unknown; readonly supplied: unknown },
      idx: number,
    ) =>
      Effect.gen(function* () {
        const ac = yield* Effect.fromResult(codecs.armCodec(cmd.arm))
        try {
          return {
            _tag: 'Sent',
            arm: cmd.arm,
            input: Schema.encodeSync(ac.input)(cmd.input) as Hashable,
            supplied: Schema.encodeSync(ac.supplied)(cmd.supplied) as Hashable,
          } as Hashable
        } catch (err) {
          return yield* new HistoryEncodeError({ phase: 'schema', entry: idx, detail: String(err) })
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
        let emittedWire: ReadonlyArray<Hashable> = outcome.emitted.map(
          e => escapeWireValue(e) as Hashable,
        )
        if (Option.isSome(armTag)) {
          const ac = yield* Effect.fromResult(codecs.armCodec(armTag.value))
          if (Option.isSome(ac.emitted)) {
            const enc = Schema.encodeSync(ac.emitted.value)
            try {
              emittedWire = outcome.emitted.map(e => enc(e) as Hashable)
            } catch (err) {
              return yield* new HistoryEncodeError({
                phase: 'schema',
                entry: idx,
                detail: String(err),
              })
            }
          }
        }
        return {
          _tag: 'Admitted',
          writes: outcome.writes.map(w => escapeWireValue(w) as Hashable),
          emitted: emittedWire,
        }
      })

    return yield* Match.valueTags(history as Decoded<M>, {
      Recorded: (h: RecordedData<M>) =>
        Effect.gen(function* () {
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            const command =
              e.command._tag === 'Sent'
                ? yield* encodeSent(e.command, i)
                : ({ _tag: 'Rejected', arm: encodeOptionString(e.command.arm) } as Hashable)
            const armTag = e.command._tag === 'Sent' ? Option.some(e.command.arm) : e.command.arm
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
          const invariants = yield* Effect.forEach(h.invariants, inv => encodeExprCore(inv))
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            const command =
              e.command._tag === 'Sent'
                ? yield* encodeSent(e.command, i)
                : ({
                    _tag: 'Raw',
                    message: escapeWireValue(e.command.message) as Hashable,
                    ...(e.command.supplied === undefined
                      ? {}
                      : { supplied: escapeWireValue(e.command.supplied) as Hashable }),
                  } as Hashable)
            const armTag = e.command._tag === 'Sent' ? Option.some(e.command.arm) : Option.none()
            const expect: Hashable = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(encodeOutcome(outcome, armTag, i), o => ({ _tag: 'Exact', outcome: o })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const encPreds = yield* Effect.forEach(predicates, p => encodeExprCore(p, i))
                  const encEmitted = Option.match(emitted, {
                    onNone: (): Hashable => ({ _tag: 'None' }),
                    onSome: list => ({
                      _tag: 'Some',
                      value: list.map(item => escapeWireValue(item) as Hashable),
                    }),
                  })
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
        Effect.forEach(h.entries, (e, i) =>
          Effect.all({
            command: encodeSent(e.command, i),
            outcome: encodeOutcome(e.outcome, Option.some(e.command.arm), i),
          }),
        ).pipe(
          Effect.map((entries): Hashable => ({
            _tag: 'Generated',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            seed: h.seed,
            bounds: h.bounds,
            assumptions: h.assumptions,
            start: startWire,
            entries,
          })),
        ),
      Witness: (h: WitnessData<M>) =>
        Effect.gen(function* () {
          const claim: Hashable = yield* Match.valueTags(h.claim, {
            StateInvariant: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Ensures: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Predicate: ({ expr }) =>
              Effect.map(encodeExprCore(expr), encoded => ({ _tag: 'Predicate', expr: encoded })),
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
  Effect.map(encodeValue(machine, history), wire => JSON.stringify(wire, undefined, options?.space))

/**
 * Decode a JSON string into a `Decoded<M>` history. Checks `maxBytes` and
 * `maxDepth` before parsing, validates `format` first, decodes with
 * `onExcessProperty: 'error'`, refuses non-core expressions, and validates
 * every write place against `machine.stateSchema`.
 */
export const decode = <M extends AnyMachine>(
  machine: M,
  json: string,
  options: DecodeOptions,
): Effect.Effect<Decoded<M>, HistoryDecodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    yield* Effect.fromResult(validateJsonLimits(json, options))
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch (err) {
      return yield* new HistoryDecodeError({ phase: 'json', detail: String(err) })
    }
    if (!isPlainRecord(parsed) || typeof parsed.format !== 'string') {
      return yield* new HistoryDecodeError({
        phase: 'format',
        detail: 'history must be a JSON object with a string "format" field',
      })
    }
    if (parsed.format !== FORMAT) {
      return yield* new HistoryDecodeError({
        phase: 'format',
        detail: `unsupported history format "${parsed.format}"; expected "${FORMAT}"`,
      })
    }

    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const jsonSchema = Schema.toCodecJson(codecs.historySchema)
    const wire = yield* Schema.decodeUnknownEffect(jsonSchema)(parsed, {
      onExcessProperty: 'error',
    }).pipe(
      Effect.mapError(err => new HistoryDecodeError({ phase: 'schema', detail: String(err) })),
    )

    const stateAst = machine.stateSchema.ast
    const validateWrites = (writes: ReadonlyArray<ObservedWrite>, entryIndex: number) =>
      Effect.forEach(writes, w =>
        isValidWritePlace(stateAst, w)
          ? Effect.void
          : Effect.fail(
              new HistoryDecodeError({
                phase: 'write-place',
                detail: `entry ${entryIndex}: write place "${w.path.join('.')}" is not a valid place of the state Schema`,
              }),
            ),
      )

    const decodeSent = (
      cmd: {
        readonly _tag: 'Sent'
        readonly arm: string
        readonly input: unknown
        readonly supplied: unknown
      },
      mode: 'host' | 'client',
      entryIndex: number,
    ) =>
      Effect.gen(function* () {
        if (!Object.hasOwn(machine.transitions, cmd.arm)) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `entry ${entryIndex}: unknown arm "${cmd.arm}"`,
          })
        }
        if (mode === 'client' && !isClientArm(machine.transitions[cmd.arm])) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `entry ${entryIndex}: client-mode history cannot send non-client arm "${cmd.arm}"`,
          })
        }
        const ac = yield* Effect.fromResult(codecs.armCodec(cmd.arm))
        const input = yield* Schema.decodeUnknownEffect(ac.input)(cmd.input, {
          onExcessProperty: 'error',
        }).pipe(
          Effect.mapError(
            err =>
              new HistoryDecodeError({
                phase: 'schema',
                detail: `entry ${entryIndex} input: ${String(err)}`,
              }),
          ),
        )
        const supplied = yield* Schema.decodeUnknownEffect(ac.supplied)(cmd.supplied, {
          onExcessProperty: 'error',
        }).pipe(
          Effect.mapError(
            err =>
              new HistoryDecodeError({
                phase: 'schema',
                detail: `entry ${entryIndex} supplied: ${String(err)}`,
              }),
          ),
        )
        return { _tag: 'Sent' as const, arm: cmd.arm, input, supplied }
      })

    const decodeOutcome = (
      outcome: Outcome<AnyMachine> | RejectedOutcome,
      armTag: Option.Option<string>,
      entryIndex: number,
    ): Effect.Effect<
      Outcome<AnyMachine> | RejectedOutcome,
      HistoryDecodeError | HistorySchemaError
    > =>
      Effect.gen(function* () {
        if (outcome._tag === 'Refused') return outcome
        yield* validateWrites(outcome.writes, entryIndex)
        const decodedWrites: Array<ObservedWrite> = []
        for (const w of outcome.writes) {
          const unesc = yield* Effect.fromResult(unescapeWireValue(w))
          decodedWrites.push(unesc as ObservedWrite)
        }
        let decodedEmitted: ReadonlyArray<unknown> = outcome.emitted
        if (Option.isSome(armTag)) {
          const ac = yield* Effect.fromResult(codecs.armCodec(armTag.value))
          if (Option.isSome(ac.emitted)) {
            const emittedSchema = ac.emitted.value
            decodedEmitted = yield* Effect.forEach(outcome.emitted, item =>
              Schema.decodeUnknownEffect(emittedSchema)(item, {
                onExcessProperty: 'error',
              }).pipe(
                Effect.mapError(
                  err =>
                    new HistoryDecodeError({
                      phase: 'schema',
                      detail: `entry ${entryIndex} emitted: ${String(err)}`,
                    }),
                ),
              ),
            )
          }
        }
        return { _tag: 'Admitted' as const, writes: decodedWrites, emitted: decodedEmitted }
      })

    const result = yield* Match.valueTags(wire, {
      Recorded: h =>
        Effect.gen(function* () {
          const entries = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            const command =
              e.command._tag === 'Sent' ? yield* decodeSent(e.command, h.mode, i) : e.command
            const armTag = e.command._tag === 'Sent' ? Option.some(e.command.arm) : e.command.arm
            const outcome = yield* decodeOutcome(e.outcome, armTag, i)
            entries.push({ command, outcome })
          }
          return { ...h, entries }
        }),
      Authored: h =>
        Effect.gen(function* () {
          const invariants = yield* Effect.forEach(h.invariants, inv =>
            decodeCoreStateExpr(machine, inv),
          )
          const entries = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            const command =
              e.command._tag === 'Sent'
                ? yield* decodeSent(e.command, h.mode, i)
                : {
                    _tag: 'Raw' as const,
                    message: yield* Effect.fromResult(unescapeWireValue(e.command.message)),
                    ...(e.command.supplied === undefined
                      ? {}
                      : {
                          supplied: yield* Effect.fromResult(unescapeWireValue(e.command.supplied)),
                        }),
                  }
            const armTag = e.command._tag === 'Sent' ? Option.some(e.command.arm) : Option.none()
            const expect: Expectation<AnyMachine> = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(decodeOutcome(outcome, armTag, i), o => ({
                  _tag: 'Exact' as const,
                  outcome: o as Outcome<AnyMachine>,
                })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const decPreds = yield* Effect.forEach(predicates, p =>
                    decodeCorePostExpr(machine, armTag, p),
                  )
                  return { _tag: 'Admitted' as const, predicates: decPreds, emitted }
                }),
              Refused: ({ pattern }) =>
                Effect.succeed<Expectation<AnyMachine>>({
                  _tag: 'Refused',
                  pattern: pattern as WhyPattern,
                }),
            })
            entries.push({ command, expect })
          }
          return { ...h, invariants, entries }
        }),
      Generated: h =>
        Effect.forEach(h.entries, (e, i) =>
          Effect.all({
            command: decodeSent(e.command, h.mode, i),
            outcome: decodeOutcome(e.outcome, Option.some(e.command.arm), i),
          }),
        ).pipe(Effect.map(entries => ({ ...h, entries }))),
      Witness: h =>
        Effect.gen(function* () {
          const claim: WitnessClaim<AnyMachine> = yield* Match.valueTags(h.claim, {
            StateInvariant: c => Effect.succeed<WitnessClaim<AnyMachine>>(c),
            Ensures: c => Effect.succeed<WitnessClaim<AnyMachine>>(c),
            Predicate: ({ expr }) =>
              Effect.map(decodeCoreStateExpr(machine, expr), decoded => ({
                _tag: 'Predicate' as const,
                expr: decoded,
              })),
          })
          const entries = yield* Effect.forEach(h.entries, (e, i) =>
            Effect.all({
              command: decodeSent(e.command, h.mode, i),
              outcome: decodeOutcome(e.outcome, Option.some(e.command.arm), i),
            }),
          )
          return { ...h, claim, entries }
        }),
    })

    return result as Decoded<M>
  })

/** Internal: hash any history (including `Recorded` for segment chaining and `Verified`). */
export const hashAny = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> =>
  Effect.flatMap(encodeValue(machine, history), wire => digest(HISTORY_DOMAIN, wire))

/**
 * Content hash (`metakit/history@1`) of an `Authored`, `Generated`, `Witness`,
 * `Decoded`, or `Verified` history over its canonical wire form.
 * Stable regardless of JSON formatting.
 */
export const hash = <M extends AnyMachine>(
  machine: M,
  history: Authored<M> | Generated<M> | Witness<M> | Decoded<M> | Verified<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> =>
  'history' in history ? Effect.succeed(history.hash) : hashAny(machine, history)
