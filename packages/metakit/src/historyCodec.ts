/**
 * History JSON decoding (`decode`) and re-exports of encoding/hashing helpers.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { isClientArm } from './machineTypes.js'
import type { Transition } from './transitionShape.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { astAtWritePath } from './historyEncode.js'
import { unescapeWireValue } from './historyEscape.js'
import { isValidWritePlace } from './historyFlow.js'
import { childElementAst, childFieldAst } from './historyRedact.js'
import {
  decodeCorePostExpr,
  decodeCoreStateExpr,
  getMachineCodecs,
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
  type Outcome,
  type RejectedOutcome,
  type WitnessClaim,
} from './historyTypes.js'
import type { WhyPattern } from './historyWire.js'
import { commandHasRedacted } from './historyWitness.js'

export { encode, encodeValue, hash, hashAny } from './historyEncode.js'

export const decodeWriteWire = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  if (w.kind === 'path' || w.kind === 'membership') {
    const valAst = astAtWritePath(stateAst, w.path)
    return Result.map(unescapeWireValue(w.value, valAst), value => ({ ...w, value }))
  }
  if (w.kind === 'keyed-field') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    const fieldAst = rowAst !== undefined ? childFieldAst(rowAst, w.field) : undefined
    return Result.map(unescapeWireValue(w.value, fieldAst), value => ({ ...w, value }))
  }
  if (w.kind === 'keyed-insert') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    return Result.map(unescapeWireValue(w.value, rowAst), value => ({ ...w, value }))
  }
  return Result.succeed(w)
}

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
          decodedWrites.push(yield* Effect.fromResult(decodeWriteWire(stateAst, w)))
        }
        let decodedEmitted: ReadonlyArray<unknown> = []
        if (Option.isSome(armTag)) {
          const arm = Object.hasOwn(machine.transitions, armTag.value)
            ? (machine.transitions[armTag.value] as Transition<unknown, unknown, unknown, unknown>)
            : undefined
          if (arm !== undefined && arm.emits.length === 0 && outcome.emitted.length > 0) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: `entry ${entryIndex}: arm "${armTag.value}" declares no emits`,
            })
          }
          const ac = yield* Effect.fromResult(codecs.armCodec(armTag.value))
          if (Option.isSome(ac.emitted)) {
            const emittedSchema = ac.emitted.value
            decodedEmitted = yield* Effect.forEach(outcome.emitted, item =>
              Schema.decodeUnknownEffect(emittedSchema)(item, {
                onExcessProperty: 'error',
              }).pipe(
                Effect.mapError(
                  () =>
                    new HistoryDecodeError({
                      phase: 'schema',
                      detail: `entry ${entryIndex} emitted record does not match schema`,
                    }),
                ),
              ),
            )
          } else {
            const items: Array<unknown> = []
            for (const item of outcome.emitted) {
              items.push(yield* Effect.fromResult(unescapeWireValue(item)))
            }
            decodedEmitted = items
          }
        } else {
          const items: Array<unknown> = []
          for (const item of outcome.emitted) {
            items.push(yield* Effect.fromResult(unescapeWireValue(item)))
          }
          decodedEmitted = items
        }
        return { _tag: 'Admitted' as const, writes: decodedWrites, emitted: decodedEmitted }
      })

    const result = yield* Match.valueTags(wire, {
      Recorded: h =>
        Effect.gen(function* () {
          const entries = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            const { command, armTag } = yield* Match.valueTags(e.command, {
              Sent: cmd =>
                Effect.map(decodeSent(cmd, h.mode, i), decoded => ({
                  command: decoded,
                  armTag: Option.some(cmd.arm),
                })),
              Rejected: cmd => Effect.succeed({ command: cmd, armTag: cmd.arm }),
            })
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
                Effect.map(decodeOutcome(outcome, armTag, i), o => ({
                  _tag: 'Exact' as const,
                  outcome: o as Outcome<AnyMachine>,
                })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const decPreds = yield* Effect.forEach(predicates, p =>
                    decodeCorePostExpr(machine, armTag, p),
                  )
                  let decEmitted = emitted
                  if (Option.isSome(emitted)) {
                    const items: Array<unknown> = []
                    const ac = Option.isSome(armTag)
                      ? yield* Effect.fromResult(codecs.armCodec(armTag.value))
                      : undefined
                    for (const item of emitted.value) {
                      if (ac !== undefined && Option.isSome(ac.emitted)) {
                        const decodedItem = yield* Schema.decodeUnknownEffect(ac.emitted.value)(
                          item,
                          { onExcessProperty: 'error' },
                        ).pipe(
                          Effect.mapError(
                            () =>
                              new HistoryDecodeError({
                                phase: 'schema',
                                detail: `entry ${i} expected emitted record does not match schema`,
                              }),
                          ),
                        )
                        items.push(decodedItem)
                      } else {
                        items.push(yield* Effect.fromResult(unescapeWireValue(item)))
                      }
                    }
                    decEmitted = Option.some(items)
                  }
                  return { _tag: 'Admitted' as const, predicates: decPreds, emitted: decEmitted }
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
          if (h.entries.length === 0) {
            return yield* new HistoryDecodeError({
              phase: 'schema',
              detail: 'Witness history must have at least one entry',
            })
          }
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
