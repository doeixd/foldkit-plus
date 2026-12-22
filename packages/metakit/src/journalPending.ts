/** Bounded JSON encoding and decoding of a queue of pending optimistic intents. */
import { Effect, Schema } from 'effect'
import { getMachineCodecs, validateJsonLimits, type ArmCodecs } from './historySchema.js'
import {
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type DecodeOptions,
  type HistoryMode,
  type SentCommand,
} from './historyTypes.js'
import { commandReadsBack, type Given } from './journalEntry.js'
import { toLog } from './journalHead.js'
import { ownList } from './journalTake.js'
import { intentIdIssue, numberOf } from './journalTypes.js'
import { isClientArm } from './machineTypes.js'
import type { Transition } from './transitionShape.js'

/** Pending intent shape for wire serialization. */
export interface PendingIntentWire<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
}

const PendingItemWireSchema = Schema.Struct({
  id: Schema.String,
  command: Schema.Struct({
    _tag: Schema.Literal('Sent'),
    arm: Schema.String,
    input: Schema.Unknown,
    supplied: Schema.Record(Schema.String, Schema.Unknown),
  }),
})

const PendingListWireSchema = Schema.Array(PendingItemWireSchema)

/** What is wrong with a queue's id, given those before it, which it joins; undefined where nothing is. */
const idIssueOf = (id: unknown, before: Set<unknown>): string | undefined => {
  const issue = intentIdIssue(id) ?? (before.has(id) ? 'a duplicate id' : undefined)
  before.add(id)
  return issue
}

/** Whether `arm`, which a caller or a text names, is one of the machine's own. */
const isArm = (machine: AnyMachine, arm: unknown): boolean =>
  typeof arm === 'string' && Object.hasOwn(machine.transitions, arm)

/** What a command gives its arm, read from a text's data; fails with the part that does not fit. */
const readGiven = (codecs: ArmCodecs, data: Given): Effect.Effect<Given, 'input' | 'supplied'> =>
  Effect.gen(function* () {
    const read = (part: 'input' | 'supplied') =>
      Schema.decodeUnknownEffect(codecs[part])(data[part], { onExcessProperty: 'error' }).pipe(
        Effect.mapError(() => part),
      )
    return { input: yield* read('input'), supplied: yield* read('supplied') }
  })

/** What a command gives its arm, as a text holds it: it decodes as itself, with its secrets absent. */
const writtenCommand = (machine: AnyMachine, arm: string, codecs: ArmCodecs, given: Given) =>
  Effect.gen(function* () {
    const encoded = yield* Effect.try(() => ({
      input: Schema.encodeSync(codecs.input)(given.input),
      supplied: Schema.encodeSync(codecs.supplied)(given.supplied),
    }))
    // cast: `toLog` copies the shape it is given
    const written = (yield* toLog(encoded, [])) as unknown as Given
    // cast: `armCodec` found `arm` in `machine`
    const sent = machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>
    yield* commandReadsBack(sent, given, yield* readGiven(codecs, written), [])
    return written
  })

/** Encode a pending optimistic intent queue to JSON using per-arm redacting codecs. */
export const encodePending = <M extends AnyMachine>(
  machine: M,
  pending: ReadonlyArray<PendingIntentWire<M>>,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const space = numberOf('space', options?.space)
    const encoded: Array<unknown> = []
    const seenIds = new Set<unknown>()
    const { value: queue } = ownList('pending', pending)
    for (let i = 0; i < queue.length; i++) {
      const { id, command } = queue[i]!
      const idIssue = idIssueOf(id, seenIds)
      if (idIssue !== undefined) {
        return yield* new HistoryEncodeError({ phase: 'schema', entry: i, detail: idIssue })
      }
      const { arm, input, supplied } = command
      if (!isArm(machine, arm)) {
        return yield* new HistoryEncodeError({ phase: 'schema', entry: i, detail: 'unknown arm' })
      }
      const ac = yield* Effect.fromResult(codecs.armCodec(arm))
      const written = yield* writtenCommand(machine, arm, ac, { input, supplied }).pipe(
        Effect.mapError(
          () =>
            new HistoryEncodeError({
              phase: 'schema',
              entry: i,
              detail: 'pending command does not match arm schema',
            }),
        ),
      )
      encoded.push({ id, command: { _tag: 'Sent', arm, ...written } })
    }
    return JSON.stringify(encoded, undefined, space)
  })

/** Decode a pending optimistic intent queue from JSON with bounded limits and unique non-empty ids. */
export const decodePending = <M extends AnyMachine>(
  machine: M,
  json: string,
  options: DecodeOptions & { readonly mode?: HistoryMode },
): Effect.Effect<ReadonlyArray<PendingIntentWire<M>>, HistoryDecodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    yield* Effect.fromResult(validateJsonLimits(json, options))
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return yield* new HistoryDecodeError({ phase: 'json', detail: 'invalid JSON syntax' })
    }
    const listJson = Schema.toCodecJson(PendingListWireSchema)
    const wire = yield* Schema.decodeUnknownEffect(listJson)(parsed, {
      onExcessProperty: 'error',
    }).pipe(
      Effect.mapError(
        () =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: 'pending queue does not match schema',
          }),
      ),
    )

    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const seenIds = new Set<unknown>()
    const mode = options.mode ?? 'host'
    const out: Array<PendingIntentWire<M>> = []

    for (let i = 0; i < wire.length; i++) {
      const item = wire[i]!
      const idIssue = idIssueOf(item.id, seenIds)
      if (idIssue !== undefined) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `pending item ${i}: ${idIssue}`,
        })
      }

      const { arm } = item.command
      if (!isArm(machine, arm)) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `pending item ${i}: unknown arm "${arm}"`,
        })
      }
      if (mode === 'client' && !isClientArm(machine.transitions[arm])) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `pending item ${i}: client mode cannot send non-client arm "${arm}"`,
        })
      }

      const ac = yield* Effect.fromResult(codecs.armCodec(arm))
      const { input, supplied } = yield* readGiven(ac, item.command).pipe(
        Effect.mapError(
          part =>
            new HistoryDecodeError({
              phase: 'schema',
              detail: `pending item ${i} ${part} does not match schema`,
            }),
        ),
      )
      out.push({
        id: item.id,
        command: { _tag: 'Sent', arm, input, supplied } as SentCommand<M>,
      })
    }
    return out
  })
