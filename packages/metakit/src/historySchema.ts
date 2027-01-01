/**
 * Machine history codecs and core-op expression validation.
 *
 * `History.schema(machine)`'s Type side is `Decoded<M>` (never branded
 * `History<M>`), so neither `History.decode` nor a caller's own
 * `Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M)))` can
 * produce an installable history.
 */
import { nodeOf } from './term.js'
import { Effect, Option, Result, Schema } from 'effect'
import { encodeExpr } from './artifactEncode.js'
import type { Hashable } from './hash.js'
import { records as recordsSchemaOf, recordsBefore } from './machineRecords.js'
import * as Node from './node.js'
import { foreignCallsIn, holdsOpaque } from './nodeReads.js'
import type { Expr } from './path.js'
import { nodeReadsRedacted } from './redactedFlow.js'
import type { Transition } from './transitionShape.js'
import { ObservedWrite } from './transitionObserveSchema.js'
import { snapshotCoreExpr } from './historyBudget.js'
import { checkMachineSecretFlow, postRedactedPaths } from './historyFlow.js'
import { buildHistoryValueCodec, failSchema } from './historyRedact.js'
import { HistoryEncodeError, HistorySchemaError, type AnyMachine } from './historyTypes.js'
import { stateCodecOf } from './historyValueCodec.js'
import { RejectedWhyWire, WhyWire } from './historyWire.js'

/** Check whether an expression uses core operators only (no foreign ops, no Opaque nodes). */
export const hasOnlyCoreOps = (node: Node.Node): boolean =>
  !holdsOpaque(node) && foreignCallsIn(node).length === 0

/** How one arm's parts are written and read. */
export interface ArmCodecs {
  readonly input: Schema.Codec<unknown, unknown>
  readonly supplied: Schema.Codec<unknown, unknown>
  readonly emitted: Option.Option<Schema.Codec<unknown, unknown>>
  /** Reads a record as one was written before `metakit-history@3`, for `historySpelling.ts`; none where no Schema of it is one a history can hold. */
  readonly emittedBefore: () => Option.Option<Schema.Codec<unknown, unknown>>
}

interface MachineCodecs {
  readonly stateCodec: Schema.Codec<unknown, unknown>
  readonly armCodec: (tag: string) => Result.Result<ArmCodecs, HistorySchemaError>
}

const machineCodecsCache = new WeakMap<object, MachineCodecs>()

const SentCommandSchema = Schema.Struct({
  _tag: Schema.Literal('Sent'),
  arm: Schema.String,
  input: Schema.Unknown,
  supplied: Schema.Record(Schema.String, Schema.Unknown),
})

const RejectedCommandSchema = Schema.Struct({
  _tag: Schema.Literal('Rejected'),
  arm: Schema.Option(Schema.String),
})

const ExactOutcomeSchema = Schema.Union([
  Schema.TaggedStruct('Admitted', {
    writes: Schema.Array(ObservedWrite),
    emitted: Schema.Array(Schema.Unknown),
  }),
  Schema.TaggedStruct('Refused', { why: WhyWire }),
])

const RejectedOutcomeSchema = Schema.TaggedStruct('Refused', { why: RejectedWhyWire })

export const ExactEntrySchema = Schema.Struct({
  command: SentCommandSchema,
  outcome: ExactOutcomeSchema,
})

export const RecordedEntrySchema = Schema.Union([
  ExactEntrySchema,
  Schema.Struct({ command: RejectedCommandSchema, outcome: RejectedOutcomeSchema }),
])

/** A `Recorded` entry whose shape is checked and whose values are still encoded. */
export type RecordedEntryWire = typeof RecordedEntrySchema.Type

/** One entry of a `Recorded` history as its JSON holds it: its shape is checked, and its values are still encoded. */
export const recordedEntryCodec = /* @__PURE__ */ Schema.toCodecJson(RecordedEntrySchema)

export const getMachineCodecs = (
  machine: AnyMachine,
): Result.Result<MachineCodecs, HistorySchemaError> => {
  const cached = machineCodecsCache.get(machine)
  if (cached !== undefined) return Result.succeed(cached)

  const state = stateCodecOf(machine.stateSchema)
  if (Result.isFailure(state)) return Result.fail(state.failure)
  const stateCodec = state.success

  const flow = checkMachineSecretFlow(machine)
  if (Result.isFailure(flow)) return Result.fail(flow.failure)

  const armCache = new Map<string, ArmCodecs>()

  const armCodec = (tag: string): Result.Result<ArmCodecs, HistorySchemaError> => {
    const existing = armCache.get(tag)
    if (existing !== undefined) return Result.succeed(existing)
    const rawArm = Object.hasOwn(machine.transitions, tag)
      ? (machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>)
      : undefined
    if (rawArm === undefined) {
      return Result.fail(
        new HistorySchemaError({
          reason: 'unsupported-declaration',
          place: [tag],
          detail: `unknown arm "${tag}"`,
        }),
      )
    }
    const given = (schema: Option.Option<Schema.Top>, part: 'input' | 'supplied') =>
      buildHistoryValueCodec(
        Option.getOrElse(schema, () => Schema.Struct({})),
        `${tag}.${part}`,
      )
    const inputRes = given(rawArm.inputSchema, 'input')
    if (Result.isFailure(inputRes)) return Result.fail(inputRes.failure)

    const suppliedRes = given(rawArm.suppliedSchema, 'supplied')
    if (Result.isFailure(suppliedRes)) return Result.fail(suppliedRes.failure)

    let emittedCodec: Option.Option<Schema.Codec<unknown, unknown>> = Option.none()
    if (rawArm.emits.length > 0) {
      let recSchema: Schema.Top
      try {
        recSchema = recordsSchemaOf(rawArm)
      } catch (err) {
        return failSchema(
          'unsupported-declaration',
          [`${tag}.emitted`],
          err instanceof Error ? err.message : 'arm emits have no derivable schema',
        )
      }
      const recBuilt = buildHistoryValueCodec(recSchema, `${tag}.emitted`)
      if (Result.isFailure(recBuilt)) return Result.fail(recBuilt.failure)
      emittedCodec = Option.some(recBuilt.success)
    }

    const built: ArmCodecs = {
      input: inputRes.success,
      supplied: suppliedRes.success,
      emitted: emittedCodec,
      emittedBefore: () =>
        Result.getSuccess(buildHistoryValueCodec(recordsBefore(rawArm), `${tag}.emitted`)),
    }
    armCache.set(tag, built)
    return Result.succeed(built)
  }

  const entry: MachineCodecs = { stateCodec, armCodec }
  machineCodecsCache.set(machine, entry)
  return Result.succeed(entry)
}

export { postRedactedPaths }

/** Encode a core-only expression to its portable artifact wire form, refusing redacted reads. */
export const encodeExprCore = (
  expr: Expr<never, unknown>,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>> = [],
  entry?: number,
): Effect.Effect<Hashable, HistoryEncodeError> => {
  let snapped: Expr<never, unknown>
  try {
    snapped = snapshotCoreExpr(expr) as Expr<never, unknown>
  } catch (err) {
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'expr',
        entry,
        detail: err instanceof Error ? err.message : 'unreadable history expression',
      }),
    )
  }
  const node = nodeOf(snapped)
  if (!hasOnlyCoreOps(node)) {
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'expr',
        entry,
        detail: 'history expressions may use core operators only (no foreign or opaque terms)',
      }),
    )
  }
  const hit = nodeReadsRedacted(node, redactedPaths)
  if (Option.isSome(hit)) {
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'expr',
        entry,
        detail: `history expression cannot read redacted place "${hit.value.join('.')}"`,
      }),
    )
  }
  return encodeExpr(snapped).pipe(
    Effect.mapError(err => new HistoryEncodeError({ phase: 'expr', entry, detail: String(err) })),
    Effect.map(artifact => artifact as unknown as Hashable),
  )
}
