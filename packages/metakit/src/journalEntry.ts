/**
 * One step as the log holds it: encoded, read back, and applied to the state
 * it ran on, which must give what the step gave.
 */
import { Effect, Match, Option, Result, SchemaAST } from 'effect'
import { decodeRecordedEntry } from './historyEntryDecode.js'
import { encodeRecordedEntry } from './historyEntryEncode.js'
import {
  UnrecordableError,
  type AnyMachine,
  type HistoryEncodeError,
  type HistoryMode,
  type HistorySchemaError,
  type RecordedEntry,
} from './historyTypes.js'
import { applyStored, type StateSchema } from './journalFold.js'
import { admit, placeText, readsBack, secretsAbsent, settledState, toLog } from './journalHead.js'
import type { SegmentEntry } from './journalTypes.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { settled } from './stateCopyMarks.js'
import type { Transition } from './transitionShape.js'

/** The arm a command was sent to; none where it was rejected before one. */
export const armsOf = (
  command: { readonly _tag: 'Sent'; readonly arm: string } | { readonly _tag: 'Rejected' },
): ReadonlyArray<string> =>
  Match.valueTags(command, { Sent: ({ arm }) => [arm], Rejected: () => [] })

/** An entry ready to commit, and the state after it. */
interface WrittenEntry<S> {
  readonly entry: SegmentEntry
  readonly next: S
}

/**
 * `ran`, the entry a step of `machine` from `state` gave with `after`, as
 * the log holds it. Every value it stores decodes as the one that ran, a
 * secret as its absence, and its stored writes give the state the step gave:
 * otherwise the log would say another thing than what happened, and the step
 * is refused as `UnrecordableError`. The step ran on a state of its own where
 * `state` can change (`lent`).
 */
export const writtenEntry = <M extends AnyMachine, S>(
  machine: M,
  schema: StateSchema<S>,
  state: S,
  mode: HistoryMode,
  ran: RecordedEntry<M>,
  after: S,
): Effect.Effect<WrittenEntry<S>, UnrecordableError | HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const place = armsOf(ran.command)
    // First, so a state no log can hold is refused by what it holds and not by how a write of it reads.
    const absent = yield* Match.valueTags(ran.outcome, {
      Refused: () => Effect.succeed(state),
      Admitted: () => settledState(schema, after),
    })
    const data = yield* toLog(yield* encodeRecordedEntry(machine, mode, ran, 0), place)
    const read = yield* decodeRecordedEntry(machine, mode, data, 0).pipe(
      Effect.catchTag('HistoryDecodeError', () =>
        Effect.fail(new UnrecordableError({ reason: 'reads-back-differently', at: place })),
      ),
    )
    // cast: what `encodeRecordedEntry` writes is an entry of this shape
    const entry = data as unknown as SegmentEntry
    if (ran.command._tag === 'Sent' && read.command._tag === 'Sent') {
      // cast: `record` names an arm of `machine`
      const arm = machine.transitions[ran.command.arm] as Transition<
        unknown,
        unknown,
        unknown,
        unknown
      >
      yield* commandReadsBack(arm, ran.command, read.command, place)
      if (ran.outcome._tag === 'Admitted' && read.outcome._tag === 'Admitted') {
        yield* emittedReadsBack(arm, ran.outcome.emitted, read.outcome.emitted, place)
      }
    }
    if (entry.outcome._tag === 'Refused') return { entry, next: state }

    const folded = applyStored(schema, state, entry.outcome.writes)
    if (Result.isFailure(folded)) {
      return yield* new UnrecordableError({
        reason: 'reads-back-differently',
        at: folded.failure.at,
      })
    }
    yield* readsBack(absent, folded.success, [])
    // Nothing can change it, so it is what the log gives from here on.
    if (settled(absent)) return { entry, next: absent }
    // Code the step ran may still hold a part of what the step gave, so what the log gives goes
    // forward in its place.
    const next = yield* Effect.fromResult(
      Result.mapError(
        admit(schema, folded.success),
        at => new UnrecordableError({ reason: 'reads-back-differently', at: placeText(at) }),
      ),
    )
    return { entry, next }
  })

type AnyArm = Transition<unknown, unknown, unknown, unknown>

/** What a command gives its arm. */
export interface Given {
  readonly input: unknown
  readonly supplied: unknown
}

/** Refuses a command whose parts `read` back as others than it `ran` with, a secret aside. */
export const commandReadsBack = (
  arm: AnyArm,
  ran: Given,
  read: Given,
  place: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    for (const part of ['input', 'supplied'] as const) {
      const at = [...place, part]
      const schema = part === 'input' ? arm.inputSchema : arm.suppliedSchema
      const held = Option.isNone(schema)
        ? ran[part]
        : yield* secretsAbsent(ran[part], SchemaAST.toType(schema.value.ast), at)
      yield* readsBack(held, read[part], at)
    }
  })

const emittedReadsBack = (
  arm: AnyArm,
  ran: ReadonlyArray<unknown>,
  read: ReadonlyArray<unknown>,
  place: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    if (ran.length === 0) return
    const ast = SchemaAST.toType(recordsSchemaOf(arm).ast)
    for (let i = 0; i < ran.length; i++) {
      const at = [...place, 'emitted', String(i)]
      yield* readsBack(yield* secretsAbsent(ran[i], ast, at), read[i], at)
    }
  })
