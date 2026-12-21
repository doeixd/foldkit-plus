/**
 * Unified history decoding (`decode`), `History.schema(machine)`, and
 * re-exports of encoding/hashing helpers.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST, SchemaGetter, SchemaIssue } from 'effect'
import { isClientArm } from './machineTypes.js'
import { isRedactedAst } from './redactedFlow.js'
import { isRedactedMarker, REDACTED_MARKER } from './redactedMarker.js'
import { prepareObserved } from './transitionObservePrepare.js'
import {
  hasNonFinite,
  hasUndefined,
  isPlainRecord,
  type ObservedWrite,
} from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { encodeValue, writeValueAst } from './historyEncode.js'
import { unescapeWireValue } from './historyEscape.js'
import { isValidWritePlace, snapshotJsonInput } from './historyFlow.js'
import {
  decodeCorePostExpr,
  decodeCoreStateExpr,
  getMachineCodecs,
  getWriteValueCodec,
  registerHistorySchemaBuilder,
  validateJsonLimits,
} from './historySchema.js'
import {
  FORMAT,
  HistoryDecodeError,
  HistorySchemaError,
  type AnyMachine,
  type DecodeOptions,
  type Decoded,
  type Expectation,
  type History,
  type Outcome,
  type WitnessClaim,
} from './historyTypes.js'
import {
  equalWhyWire,
  isStepOneWhyWire,
  sameSegments,
  stopStringPathAtRedacted,
  stopWhyWire,
  stopWirePlaceAtRedacted,
  type WhyPattern,
} from './historyWire.js'
import { commandHasRedacted } from './historyWitness.js'

export { encode, encodeValue, hash, hashAny } from './historyEncode.js'

const decodeWriteTargetValue = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
): Result.Result<unknown, HistoryDecodeError> => {
  if (targetAst === undefined) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'write place has no schema' }),
    )
  }
  const typeAst = SchemaAST.toType(targetAst)
  const codec = getWriteValueCodec(typeAst)
  let decoded: unknown
  try {
    decoded = Schema.decodeUnknownSync(codec)(raw, { onExcessProperty: 'error' })
  } catch {
    return Result.fail(
      new HistoryDecodeError({ phase: 'schema', detail: 'write value does not match schema' }),
    )
  }
  if (isRedactedAst(typeAst) && decoded === undefined && isRedactedMarker(raw)) {
    return Result.succeed(REDACTED_MARKER)
  }
  const observed = prepareObserved(decoded)
  if (hasUndefined(observed) || hasNonFinite(observed)) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: 'write value holds unencoded undefined or non-finite number',
      }),
    )
  }
  return Result.succeed(observed)
}

export const decodeWriteWire = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  if (
    w.kind === 'path' ||
    w.kind === 'membership' ||
    w.kind === 'keyed-field' ||
    w.kind === 'keyed-insert'
  ) {
    return Result.map(decodeWriteTargetValue(writeValueAst(stateAst, w), w.value), value => ({
      ...w,
      value,
    }))
  }
  return Result.succeed(w)
}

const isPatternStopped = (pattern: WhyPattern, stateAst: SchemaAST.AST): boolean =>
  Match.valueTags(pattern, {
    Input: () => true,
    Supplied: () => true,
    UnknownMessage: () => true,
    Guard: () => true,
    GuardRefused: () => true,
    Evaluation: () => true,
    State: p => p.at === undefined || sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at)),
    Unwritable: p =>
      p.target === undefined ||
      p.target.length === stopStringPathAtRedacted(stateAst, p.target).length,
    Invalid: p =>
      (p.at === undefined || sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))) &&
      (p.origin === undefined ||
        Match.valueTags(p.origin, {
          Write: ({ target }) =>
            target.length === stopStringPathAtRedacted(stateAst, target).length,
          Selection: ({ place }) => sameSegments(place, stopWirePlaceAtRedacted(stateAst, place)),
        })),
    Unreadable: p => {
      if (p.at === undefined) return true
      if (p.stage === 'Input' || p.stage === 'Supplied') return p.at.length === 0
      return sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))
    },
    Unavailable: p => {
      if (p.at === undefined) return true
      if (p.stage === 'Input' || p.stage === 'Supplied') return p.at.length === 0
      return sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))
    },
  })

/**
 * Decode an untrusted parsed/in-memory wire value into a validated `Decoded<M>`.
 * Shared single pipeline used by both `History.decode` and `History.schema(M)`.
 */
const decodeParsed = <M extends AnyMachine>(
  machine: M,
  raw: unknown,
): Effect.Effect<Decoded<M>, HistoryDecodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.fromResult(snapshotJsonInput(raw))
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
      Effect.mapError(
        () => new HistoryDecodeError({ phase: 'schema', detail: 'history does not match schema' }),
      ),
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

    const checkArmAllowed = (armTag: string, mode: 'host' | 'client', detailPrefix: string) =>
      Effect.gen(function* () {
        if (!Object.hasOwn(machine.transitions, armTag)) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `${detailPrefix}: unknown arm "${armTag}"`,
          })
        }
        if (mode === 'client' && !isClientArm(machine.transitions[armTag])) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `${detailPrefix}: client-mode history cannot use non-client arm "${armTag}"`,
          })
        }
      })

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
        yield* checkArmAllowed(cmd.arm, mode, `entry ${entryIndex}`)
        const ac = yield* Effect.fromResult(codecs.armCodec(cmd.arm))
        const input = yield* Schema.decodeUnknownEffect(ac.input)(cmd.input, {
          onExcessProperty: 'error',
        }).pipe(
          Effect.mapError(
            () =>
              new HistoryDecodeError({
                phase: 'schema',
                detail: `entry ${entryIndex} input does not match schema`,
              }),
          ),
        )
        const supplied = yield* Schema.decodeUnknownEffect(ac.supplied)(cmd.supplied, {
          onExcessProperty: 'error',
        }).pipe(
          Effect.mapError(
            () =>
              new HistoryDecodeError({
                phase: 'schema',
                detail: `entry ${entryIndex} supplied does not match schema`,
              }),
          ),
        )
        return { _tag: 'Sent' as const, arm: cmd.arm, input, supplied }
      })

    const decodeEmittedList = (
      armTag: Option.Option<string>,
      rawEmitted: ReadonlyArray<unknown>,
      entryIndex: number,
      label: string,
    ): Effect.Effect<ReadonlyArray<unknown>, HistoryDecodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        if (Option.isSome(armTag)) {
          const arm = Object.hasOwn(machine.transitions, armTag.value)
            ? (machine.transitions[armTag.value] as Transition<unknown, unknown, unknown, unknown>)
            : undefined
          if (arm !== undefined && arm.emits.length === 0 && rawEmitted.length > 0) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: `entry ${entryIndex}: arm "${armTag.value}" declares no emits`,
            })
          }
          const ac = yield* Effect.fromResult(codecs.armCodec(armTag.value))
          if (Option.isSome(ac.emitted)) {
            const emittedSchema = ac.emitted.value
            return yield* Effect.forEach(rawEmitted, item =>
              Schema.decodeUnknownEffect(emittedSchema)(item, {
                onExcessProperty: 'error',
              }).pipe(
                Effect.mapError(
                  () =>
                    new HistoryDecodeError({
                      phase: 'schema',
                      detail: `entry ${entryIndex} ${label} does not match schema`,
                    }),
                ),
              ),
            )
          }
        }
        const items: Array<unknown> = []
        for (const item of rawEmitted) {
          items.push(yield* Effect.fromResult(unescapeWireValue(item)))
        }
        return items
      })

    const decodeOutcome = (
      outcome: Outcome<AnyMachine>,
      armTag: Option.Option<string>,
      entryIndex: number,
      allowStepOneRefusal: boolean,
    ): Effect.Effect<Outcome<AnyMachine>, HistoryDecodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        if (outcome._tag === 'Refused') {
          if (!allowStepOneRefusal && isStepOneWhyWire(outcome.why)) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: `entry ${entryIndex}: Sent entry cannot carry step-1 refusal "${outcome.why._tag}"`,
            })
          }
          if (!equalWhyWire(outcome.why, stopWhyWire(outcome.why, stateAst))) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: `entry ${entryIndex}: refusal place is not stopped at redacted boundary`,
            })
          }
          return outcome
        }
        yield* validateWrites(outcome.writes, entryIndex)
        const decodedWrites: Array<ObservedWrite> = []
        for (const w of outcome.writes) {
          decodedWrites.push(yield* Effect.fromResult(decodeWriteWire(stateAst, w)))
        }
        const decodedEmitted = yield* decodeEmittedList(
          armTag,
          outcome.emitted,
          entryIndex,
          'emitted record',
        )
        return { _tag: 'Admitted' as const, writes: decodedWrites, emitted: decodedEmitted }
      })

    const result = yield* Match.valueTags(wire, {
      Recorded: h =>
        Effect.gen(function* () {
          const entries = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            switch (e.command._tag) {
              case 'Rejected':
                if (Option.isSome(e.command.arm)) {
                  yield* checkArmAllowed(e.command.arm.value, h.mode, `entry ${i}`)
                }
                entries.push({ command: e.command, outcome: e.outcome })
                break
              case 'Sent': {
                const command = yield* decodeSent(e.command, h.mode, i)
                const outcome = yield* decodeOutcome(
                  e.outcome as Outcome<AnyMachine>,
                  Option.some(e.command.arm),
                  i,
                  false,
                )
                entries.push({ command, outcome })
                break
              }
              default:
                return e.command satisfies never
            }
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
            const { command, armTag } = yield* Match.valueTags(e.command, {
              Sent: cmd =>
                Effect.map(decodeSent(cmd, h.mode, i), decoded => ({
                  command: decoded,
                  armTag: Option.some(cmd.arm),
                })),
              Raw: cmd =>
                Effect.gen(function* () {
                  const message = yield* Effect.fromResult(unescapeWireValue(cmd.message))
                  const supplied =
                    cmd.supplied === undefined
                      ? undefined
                      : yield* Effect.fromResult(unescapeWireValue(cmd.supplied))
                  return {
                    command: {
                      _tag: 'Raw' as const,
                      message,
                      ...(supplied === undefined ? {} : { supplied }),
                    },
                    armTag: Option.none<string>(),
                  }
                }),
            })
            if (e.expect._tag !== 'Exact' && command._tag === 'Sent') {
              const arm = machine.transitions[command.arm] as
                | Transition<unknown, unknown, unknown, unknown>
                | undefined
              if (arm !== undefined && commandHasRedacted(arm, command)) {
                return yield* new HistoryDecodeError({
                  phase: 'schema',
                  detail: `entry ${i}: non-exact expectation cannot hold a redacted command`,
                })
              }
            }
            const expect: Expectation<AnyMachine> = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(decodeOutcome(outcome, armTag, i, command._tag === 'Raw'), o => ({
                  _tag: 'Exact' as const,
                  outcome: o as Outcome<AnyMachine>,
                })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const decPreds = yield* Effect.forEach(predicates, p =>
                    decodeCorePostExpr(machine, armTag, p),
                  )
                  const decEmitted = Option.isSome(emitted)
                    ? Option.some(
                        yield* decodeEmittedList(
                          armTag,
                          emitted.value,
                          i,
                          'expected emitted record',
                        ),
                      )
                    : emitted
                  return { _tag: 'Admitted' as const, predicates: decPreds, emitted: decEmitted }
                }),
              Refused: ({ pattern }) => {
                const pat = pattern as WhyPattern
                if (!isPatternStopped(pat, stateAst)) {
                  return Effect.fail(
                    new HistoryDecodeError({
                      phase: 'schema',
                      detail: `entry ${i}: refusal pattern place is not stopped at redacted boundary`,
                    }),
                  )
                }
                return Effect.succeed<Expectation<AnyMachine>>({
                  _tag: 'Refused',
                  pattern: pat,
                })
              },
            })
            entries.push({ command, expect })
          }
          return { ...h, invariants, entries }
        }),
      Generated: h =>
        Effect.forEach(h.entries, (e, i) =>
          Effect.all({
            command: decodeSent(e.command, h.mode, i),
            outcome: decodeOutcome(e.outcome, Option.some(e.command.arm), i, false),
          }),
        ).pipe(Effect.map(entries => ({ ...h, entries }))),
      Witness: h =>
        Effect.gen(function* () {
          if (h.entries.length === 0) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: 'Witness history must have at least one entry',
            })
          }
          const claim: WitnessClaim<AnyMachine> = yield* Match.valueTags(h.claim, {
            StateInvariant: c => {
              if (!sameSegments(c.at, stopWirePlaceAtRedacted(stateAst, c.at))) {
                return Effect.fail(
                  new HistoryDecodeError({
                    phase: 'schema',
                    detail: 'Witness StateInvariant place passes past a redacted ancestor',
                  }),
                )
              }
              return Effect.succeed<WitnessClaim<AnyMachine>>(c)
            },
            Ensures: c =>
              Effect.gen(function* () {
                yield* checkArmAllowed(c.arm, h.mode, 'Witness Ensures claim')
                return c as WitnessClaim<AnyMachine>
              }),
            Predicate: ({ expr }) =>
              Effect.map(decodeCoreStateExpr(machine, expr), decoded => ({
                _tag: 'Predicate' as const,
                expr: decoded,
              })),
          })
          const entries = yield* Effect.forEach(h.entries, (e, i) =>
            Effect.all({
              command: decodeSent(e.command, h.mode, i),
              outcome: decodeOutcome(e.outcome, Option.some(e.command.arm), i, false),
            }),
          )
          return { ...h, claim, entries }
        }),
    })

    return result as Decoded<M>
  })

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
    } catch {
      return yield* new HistoryDecodeError({ phase: 'json', detail: 'invalid JSON syntax' })
    }
    return yield* decodeParsed(machine, parsed)
  })

/**
 * The unified Effect Schema of a history for `machine`: runs the exact same
 * redacting, validating, and escaping pipeline as `History.encode` and
 * `History.decode`. Its Type side is `Decoded<M>` (never branded `History<M>`).
 */
export const schema = <M extends AnyMachine>(machine: M): Schema.Codec<Decoded<M>, unknown> => {
  const built = getMachineCodecs(machine)
  if (Result.isFailure(built)) throw built.failure
  return Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect((wire: unknown) =>
        decodeParsed(machine, wire).pipe(
          Effect.mapError(err => new SchemaIssue.InvalidValue({ message: err.detail })),
        ),
      ),
      encode: SchemaGetter.transformEffect((val: unknown) =>
        encodeValue(machine, val as History<M> | Decoded<M>).pipe(
          Effect.mapError(err => new SchemaIssue.InvalidValue({ message: err.detail })),
        ),
      ),
    }),
  ) as Schema.Codec<Decoded<M>, unknown>
}

registerHistorySchemaBuilder(schema)
