/**
 * How a history reads a state, a write and one entry back from JSON. Every
 * kind of history (`historyCodec.ts`) and a journal read them with these.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { isClientArm } from './machineTypes.js'
import { type ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { unescapeWireValue } from './historyEscape.js'
import { isValidWritePlace, writeValueAst } from './historyFlow.js'
import {
  decodeKeyedInsertWrite,
  decodeWriteTargetValue,
  getMachineCodecs,
  recordedEntryCodec,
  type RecordedEntryWire,
  stateCodecOf,
} from './historySchema.js'
import {
  HistoryDecodeError,
  HistorySchemaError,
  type AnyMachine,
  type HistoryMode,
  type Outcome,
  type RecordedEntry,
} from './historyTypes.js'
import { equalWhyWire, isStepOneWhyWire, stopWhyWire } from './historyWire.js'

export const decodeWriteWire = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  if (w.kind === 'keyed-insert') return decodeKeyedInsertWrite(stateAst, w)
  if (w.kind === 'path' || w.kind === 'membership' || w.kind === 'keyed-field') {
    return Result.map(decodeWriteTargetValue(writeValueAst(stateAst, w), w.value), value => ({
      ...w,
      value,
    }))
  }
  return Result.succeed(w)
}

/** The decoders of an entry's parts, for a history of `machine`: every kind of history and a journal read an entry with these. */
export const entryDecoders = (machine: AnyMachine) =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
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

    const decodeRecorded = (
      e: Pick<RecordedEntryWire, 'command' | 'outcome'>,
      mode: HistoryMode,
      entryIndex: number,
    ) =>
      Effect.gen(function* () {
        switch (e.command._tag) {
          case 'Rejected':
            if (Option.isSome(e.command.arm)) {
              yield* checkArmAllowed(e.command.arm.value, mode, `entry ${entryIndex}`)
            }
            return { command: e.command, outcome: e.outcome }
          case 'Sent': {
            const command = yield* decodeSent(e.command, mode, entryIndex)
            const outcome = yield* decodeOutcome(
              e.outcome as Outcome<AnyMachine>,
              Option.some(e.command.arm),
              entryIndex,
              false,
            )
            return { command, outcome }
          }
          default:
            return e.command satisfies never
        }
      })

    return { checkArmAllowed, decodeSent, decodeEmittedList, decodeOutcome, decodeRecorded }
  })

/** Decode one entry of a `Recorded` history of `machine` from its JSON, the entry at `index` of its list. */
export const decodeRecordedEntry = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  raw: unknown,
  index: number,
): Effect.Effect<RecordedEntry<M>, HistoryDecodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const wire = yield* Schema.decodeUnknownEffect(recordedEntryCodec)(raw, {
      onExcessProperty: 'error',
    }).pipe(
      Effect.mapError(
        () =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: `entry ${index} does not match schema`,
          }),
      ),
    )
    const { decodeRecorded } = yield* entryDecoders(machine)
    // cast: decoded with the codecs of `machine`'s own arm
    return (yield* decodeRecorded(wire, mode, index)) as RecordedEntry<M>
  })

/** Decode a state of `schema` from its JSON, as a history's start holds it. */
export const decodeState = <S>(
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  raw: unknown,
): Effect.Effect<S, HistoryDecodeError | HistorySchemaError> =>
  Effect.flatMap(Effect.fromResult(stateCodecOf(schema)), codec =>
    Schema.decodeUnknownEffect(codec)(raw).pipe(
      Effect.mapBoth({
        onFailure: () =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: 'start does not match the state schema',
          }),
        // cast: decoded with the codec of `schema`
        onSuccess: state => state as S,
      }),
    ),
  )
