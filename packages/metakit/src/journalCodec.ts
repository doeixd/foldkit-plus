/**
 * Bounded JSON encoding and decoding for journal envelopes (`metakit-journal@1`)
 * and pending optimistic intent queues.
 */
import { Effect, Match, Option, Result, Schema } from 'effect'
import type { Digest, Hashable } from './hash.js'
import { decode as decodeHistory } from './historyCodec.js'
import { decodeWriteWire } from './historyEntryDecode.js'
import { encodeValue } from './historyEncode.js'
import { encodeWriteWire } from './historyEntryEncode.js'
import { isValidWritePlace } from './historyFlow.js'
import { getMachineCodecs, validateJsonLimits } from './historySchema.js'
import {
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type DecodeOptions,
  type HistoryMode,
  type RecordedData,
  type SentCommand,
} from './historyTypes.js'
import { RetentionPolicySchema, type RetentionPolicy } from './journalRetention.js'
import {
  authority,
  intentIdIssue,
  stream,
  type AuthorityId,
  type SegmentBoundary,
  type StreamId,
  type StreamSnapshot,
} from './journalTypes.js'
import { isClientArm } from './machineTypes.js'
import { schemaFingerprint } from './schemaInterface.js'
import { isPlainRecord, ObservedWrite } from './transitionObserveSchema.js'

/** Wire format identifier for MetaKit journal envelopes. */
export const JOURNAL_FORMAT = 'metakit-journal@1' as const

/** One unbranded decoded segment inside a `DecodedJournalEnvelope`. */
export interface DecodedJournalSegment<M extends AnyMachine = AnyMachine> {
  readonly index: number
  readonly baseRevision: number
  readonly endRevision: number
  readonly boundary: SegmentBoundary
  readonly recorded: RecordedData<M>
}

/** Unbranded journal envelope decoded from JSON bytes. Accepted by `verifyDecoded`, refused by `replay`. */
export interface DecodedJournalEnvelope<M extends AnyMachine = AnyMachine> {
  readonly format: typeof JOURNAL_FORMAT
  readonly stream: StreamId
  readonly policy: RetentionPolicy
  readonly floorRevision: number
  readonly headRevision: number
  readonly entriesSinceCompact: number
  readonly segments: ReadonlyArray<DecodedJournalSegment<M>>
}

/** Pending intent shape for wire serialization. */
export interface PendingIntentWire<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
}

const BoundaryWireSchema = Schema.Union([
  Schema.TaggedStruct('Initial', {}),
  Schema.TaggedStruct('Checkpoint', {}),
  Schema.TaggedStruct('Migration', {
    migration: Schema.Option(Schema.String),
    fromStateSchema: Schema.String,
    toStateSchema: Schema.String,
  }),
  Schema.TaggedStruct('Installed', {
    authority: Schema.String,
    writes: Schema.Array(ObservedWrite),
  }),
]).pipe(Schema.toTaggedUnion('_tag'))

const SegmentWireSchema = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  baseRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  endRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  boundary: BoundaryWireSchema,
  recorded: Schema.Unknown,
})

const EnvelopeWireSchema = Schema.Struct({
  format: Schema.Literal(JOURNAL_FORMAT),
  stream: Schema.String,
  policy: RetentionPolicySchema,
  floorRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  headRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  entriesSinceCompact: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  segments: Schema.Array(SegmentWireSchema),
})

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

const indexMachinesBySchema = (
  machines: AnyMachine | ReadonlyArray<AnyMachine>,
): Effect.Effect<ReadonlyMap<string, AnyMachine>, HistoryEncodeError> =>
  Effect.gen(function* () {
    const list = Array.isArray(machines) ? machines : [machines]
    const bySchema = new Map<string, AnyMachine>()
    for (const m of list) {
      const fp = yield* schemaFingerprint(m.stateSchema).pipe(
        Effect.mapError(err => new HistoryEncodeError({ phase: 'hash', detail: String(err) })),
      )
      bySchema.set(fp, m)
    }
    return bySchema
  })

const encodeBoundaryWire = (
  stateAst: import('effect').SchemaAST.AST,
  boundary: SegmentBoundary,
): Hashable =>
  Match.valueTags(boundary, {
    Initial: () => ({ _tag: 'Initial' }),
    Checkpoint: () => ({ _tag: 'Checkpoint' }),
    Migration: b => ({
      _tag: 'Migration',
      migration: Option.match(b.migration, {
        onNone: () => ({ _tag: 'None' }),
        onSome: value => ({ _tag: 'Some', value }),
      }),
      fromStateSchema: b.fromStateSchema,
      toStateSchema: b.toStateSchema,
    }),
    Installed: b => ({
      _tag: 'Installed',
      authority: b.authority.name,
      writes: b.writes.map(w => encodeWriteWire(stateAst, w)),
    }),
  })

/**
 * Encode a `StreamSnapshot` into a `metakit-journal@1` JSON string.
 * Accepts a single machine or an array of machines for multi-version migrated streams.
 */
export const encodeEnvelope = <M extends AnyMachine>(
  machines: M | ReadonlyArray<AnyMachine>,
  snapshot: StreamSnapshot,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const bySchema = yield* indexMachinesBySchema(machines)
    const encodedSegments: Array<Hashable> = []
    for (let i = 0; i < snapshot.segments.length; i++) {
      const seg = snapshot.segments[i]!
      const machine = bySchema.get(seg.recorded.pins.stateSchema)
      if (machine === undefined) {
        return yield* new HistoryEncodeError({
          phase: 'schema',
          entry: i,
          detail: `no machine provided for segment ${seg.index} stateSchema pin`,
        })
      }
      const recordedWire = yield* encodeValue(machine, seg.recorded)
      encodedSegments.push({
        index: seg.index,
        baseRevision: seg.baseRevision,
        endRevision: seg.endRevision,
        boundary: encodeBoundaryWire(machine.stateSchema.ast, seg.boundary),
        recorded: recordedWire,
      })
    }
    const policyWire = Schema.encodeSync(Schema.toCodecJson(RetentionPolicySchema))(
      snapshot.policy,
    ) as Hashable
    const wire = {
      format: JOURNAL_FORMAT,
      stream: snapshot.stream.name,
      policy: policyWire,
      floorRevision: snapshot.floorRevision,
      headRevision: snapshot.headRevision,
      entriesSinceCompact: snapshot.entriesSinceCompact,
      segments: encodedSegments,
    }
    return JSON.stringify(wire, undefined, options?.space)
  })

const parseIdentifier = <T>(
  ctor: (name: string) => T,
  name: string,
  detailPrefix: string,
): Result.Result<T, HistoryDecodeError> => {
  try {
    return Result.succeed(ctor(name))
  } catch (err) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: `${detailPrefix}: ${err instanceof Error ? err.message : String(err)}`,
      }),
    )
  }
}

/**
 * Decode a `metakit-journal@1` JSON string into an unbranded `DecodedJournalEnvelope`.
 * Enforces `maxBytes`/`maxDepth`, `onExcessProperty: 'error'`, identifier validation,
 * `Installed` write-place validation, and all structural revision invariants.
 */
export const decodeEnvelope = <M extends AnyMachine>(
  machines: M | ReadonlyArray<AnyMachine>,
  json: string,
  options: DecodeOptions,
): Effect.Effect<DecodedJournalEnvelope<M>, HistoryDecodeError | HistorySchemaError> =>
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
        detail: 'journal envelope must be a JSON object with a string "format" field',
      })
    }
    if (parsed.format !== JOURNAL_FORMAT) {
      return yield* new HistoryDecodeError({
        phase: 'format',
        detail: `unsupported journal format "${parsed.format}"; expected "${JOURNAL_FORMAT}"`,
      })
    }

    const envelopeJson = Schema.toCodecJson(EnvelopeWireSchema)
    const wire = yield* Schema.decodeUnknownEffect(envelopeJson)(parsed, {
      onExcessProperty: 'error',
    }).pipe(
      Effect.mapError(
        () => new HistoryDecodeError({ phase: 'schema', detail: 'envelope does not match schema' }),
      ),
    )

    const streamId = yield* Effect.fromResult(
      parseIdentifier(stream, wire.stream, 'invalid stream'),
    )
    if (!Number.isSafeInteger(wire.entriesSinceCompact) || wire.entriesSinceCompact < 0) {
      return yield* new HistoryDecodeError({
        phase: 'schema',
        detail: 'entriesSinceCompact must be a non-negative safe integer',
      })
    }
    if (wire.segments.length === 0) {
      return yield* new HistoryDecodeError({
        phase: 'schema',
        detail: 'journal envelope must contain at least one segment',
      })
    }

    const bySchema = yield* indexMachinesBySchema(machines).pipe(
      Effect.mapError(err => new HistoryDecodeError({ phase: 'schema', detail: err.detail })),
    )

    const segments: Array<DecodedJournalSegment<M>> = []
    for (let i = 0; i < wire.segments.length; i++) {
      const seg = wire.segments[i]!
      if (
        !isPlainRecord(seg.recorded) ||
        !isPlainRecord(seg.recorded.pins) ||
        typeof seg.recorded.pins.stateSchema !== 'string'
      ) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `segment ${seg.index}: missing pins.stateSchema`,
        })
      }
      const machine = bySchema.get(seg.recorded.pins.stateSchema)
      if (machine === undefined) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `segment ${seg.index}: no machine matches stateSchema pin`,
        })
      }

      const decodedHist = yield* decodeHistory(machine, JSON.stringify(seg.recorded), options)
      if (decodedHist._tag !== 'Recorded') {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `segment ${seg.index}: recorded payload must be a Recorded history`,
        })
      }

      const stateAst = machine.stateSchema.ast
      const boundary: SegmentBoundary = yield* Match.valueTags(seg.boundary, {
        Initial: () => Effect.succeed<SegmentBoundary>({ _tag: 'Initial' }),
        Checkpoint: () => Effect.succeed<SegmentBoundary>({ _tag: 'Checkpoint' }),
        Migration: b =>
          Effect.succeed<SegmentBoundary>({
            _tag: 'Migration',
            migration: Option.map(b.migration, v => v as Digest<'machine-migration'>),
            fromStateSchema: b.fromStateSchema as Digest<'schema'>,
            toStateSchema: b.toStateSchema as Digest<'schema'>,
          }),
        Installed: b =>
          Effect.gen(function* () {
            const authId: AuthorityId = yield* Effect.fromResult(
              parseIdentifier(authority, b.authority, `segment ${seg.index}: invalid authority`),
            )
            const writes = []
            for (const w of b.writes) {
              if (!isValidWritePlace(stateAst, w)) {
                return yield* new HistoryDecodeError({
                  phase: 'write-place',
                  detail: `segment ${seg.index}: installed write place "${w.path.join('.')}" is invalid`,
                })
              }
              writes.push(yield* Effect.fromResult(decodeWriteWire(stateAst, w)))
            }
            return { _tag: 'Installed', authority: authId, writes } as SegmentBoundary
          }),
      })

      if (seg.endRevision !== seg.baseRevision + decodedHist.entries.length) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `segment ${seg.index}: endRevision does not match baseRevision + entries.length`,
        })
      }
      if (i === 0) {
        const initErr = Match.valueTags(boundary, {
          Initial: () => {
            if (seg.index !== 0) return 'initial segment must start at index 0'
            if (seg.baseRevision !== 0) return 'initial segment must start at baseRevision 0'
            return undefined
          },
          Migration: b =>
            b.toStateSchema !== decodedHist.pins.stateSchema
              ? `segment ${seg.index}: migration toStateSchema does not match segment stateSchema pin`
              : undefined,
          Checkpoint: () => undefined,
          Installed: () => undefined,
        })
        if (initErr !== undefined) {
          return yield* new HistoryDecodeError({ phase: 'schema', detail: initErr })
        }
      } else {
        const prev = segments[i - 1]!
        if (seg.index !== prev.index + 1) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `segment index discontinuity at ${seg.index}; expected ${prev.index + 1}`,
          })
        }
        if (
          boundary._tag === 'Migration' &&
          (boundary.fromStateSchema !== prev.recorded.pins.stateSchema ||
            boundary.toStateSchema !== decodedHist.pins.stateSchema)
        ) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `segment ${seg.index}: migration stateSchema pins do not match adjacent segments`,
          })
        }
        const expectedBase = Match.valueTags(boundary, {
          Initial: () => -1,
          Checkpoint: () => prev.endRevision,
          Installed: () => prev.endRevision + 1,
          Migration: () => prev.endRevision + 1,
        })
        if (seg.baseRevision !== expectedBase) {
          return yield* new HistoryDecodeError({
            phase: 'schema',
            detail: `segment ${seg.index}: baseRevision ${seg.baseRevision} does not match expected ${expectedBase}`,
          })
        }
      }

      segments.push({
        index: seg.index,
        baseRevision: seg.baseRevision,
        endRevision: seg.endRevision,
        boundary,
        recorded: decodedHist as RecordedData<M>,
      })
    }

    if (wire.floorRevision !== segments[0]!.baseRevision) {
      return yield* new HistoryDecodeError({
        phase: 'schema',
        detail: 'floorRevision does not match segments[0].baseRevision',
      })
    }
    if (wire.headRevision !== segments[segments.length - 1]!.endRevision) {
      return yield* new HistoryDecodeError({
        phase: 'schema',
        detail: 'headRevision does not match segments[last].endRevision',
      })
    }

    return Object.freeze({
      format: JOURNAL_FORMAT,
      stream: streamId,
      policy: wire.policy,
      floorRevision: wire.floorRevision,
      headRevision: wire.headRevision,
      entriesSinceCompact: wire.entriesSinceCompact,
      segments: Object.freeze(segments),
    })
  })

/** Encode a pending optimistic intent queue to JSON using per-arm redacting codecs. */
export const encodePending = <M extends AnyMachine>(
  machine: M,
  pending: ReadonlyArray<PendingIntentWire<M>>,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const encoded: Array<Hashable> = []
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i]!
      const ac = yield* Effect.fromResult(codecs.armCodec(item.command.arm))
      try {
        encoded.push({
          id: item.id,
          command: {
            _tag: 'Sent',
            arm: item.command.arm,
            input: Schema.encodeSync(ac.input)(item.command.input) as Hashable,
            supplied: Schema.encodeSync(ac.supplied)(item.command.supplied) as Hashable,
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
    const seenIds = new Set<string>()
    const mode = options.mode ?? 'host'
    const out: Array<PendingIntentWire<M>> = []

    for (let i = 0; i < wire.length; i++) {
      const item = wire[i]!
      const idIssue = intentIdIssue(item.id)
      if (idIssue !== undefined) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `pending item ${i}: ${idIssue}`,
        })
      }
      if (seenIds.has(item.id)) {
        return yield* new HistoryDecodeError({
          phase: 'schema',
          detail: `pending item ${i}: duplicate id "${item.id}"`,
        })
      }
      seenIds.add(item.id)

      const { arm } = item.command
      if (!Object.hasOwn(machine.transitions, arm)) {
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
