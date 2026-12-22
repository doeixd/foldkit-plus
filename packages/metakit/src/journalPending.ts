/** Bounded JSON encoding and decoding of a queue of pending optimistic intents. */
import { Effect, Schema } from 'effect'
import type { Hashable } from './hash.js'
import { getMachineCodecs, validateJsonLimits } from './historySchema.js'
import {
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type DecodeOptions,
  type HistoryMode,
  type SentCommand,
} from './historyTypes.js'
import { intentIdIssue } from './journalTypes.js'
import { isClientArm } from './machineTypes.js'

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

/** Encode a pending optimistic intent queue to JSON using per-arm redacting codecs. */
export const encodePending = <M extends AnyMachine>(
  machine: M,
  pending: ReadonlyArray<PendingIntentWire<M>>,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const encoded: Array<Hashable> = []
    const seenIds = new Set<unknown>()
    for (let i = 0; i < pending.length; i++) {
      const { id, command } = pending[i]!
      const idIssue = idIssueOf(id, seenIds)
      if (idIssue !== undefined) {
        return yield* new HistoryEncodeError({ phase: 'schema', entry: i, detail: idIssue })
      }
      const { arm, input, supplied } = command
      if (!isArm(machine, arm)) {
        return yield* new HistoryEncodeError({ phase: 'schema', entry: i, detail: 'unknown arm' })
      }
      const ac = yield* Effect.fromResult(codecs.armCodec(arm))
      try {
        encoded.push({
          id,
          command: {
            _tag: 'Sent',
            arm,
            input: Schema.encodeSync(ac.input)(input) as Hashable,
            supplied: Schema.encodeSync(ac.supplied)(supplied) as Hashable,
          },
        })
      } catch {
        return yield* new HistoryEncodeError({
          phase: 'schema',
          entry: i,
          detail: 'pending command does not match arm schema',
        })
      }
    }
    return JSON.stringify(encoded, undefined, options?.space)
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
      const input = yield* Schema.decodeUnknownEffect(ac.input)(item.command.input, {
        onExcessProperty: 'error',
      }).pipe(
        Effect.mapError(
          () =>
            new HistoryDecodeError({
              phase: 'schema',
              detail: `pending item ${i} input does not match schema`,
            }),
        ),
      )
      const supplied = yield* Schema.decodeUnknownEffect(ac.supplied)(item.command.supplied, {
        onExcessProperty: 'error',
      }).pipe(
        Effect.mapError(
          () =>
            new HistoryDecodeError({
              phase: 'schema',
              detail: `pending item ${i} supplied does not match schema`,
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
