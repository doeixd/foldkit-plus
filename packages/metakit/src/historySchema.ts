/**
 * Machine history codecs, JSON byte/depth limit checking, and core-op
 * expression validation.
 *
 * `History.schema(machine)`'s Type side is `Decoded<M>` (never branded
 * `History<M>`), so neither `History.decode` nor a caller's own
 * `Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M)))` can
 * produce an installable history.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { encodeExpr } from './artifactEncode.js'
import { PortableArtifact } from './artifactSchema.js'
import type { Hashable } from './hash.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import * as Node from './node.js'
import type { Expr } from './path.js'
import { collectRedactedPaths, nodeReadsRedacted } from './redactedFlow.js'
import type { Transition } from './transitionShape.js'
import { ObservedWrite } from './transitionObserveSchema.js'
import { snapshotCoreExpr } from './historyBudget.js'
import { checkMachineSecretFlow, postRedactedPaths } from './historyFlow.js'
import { buildHistoryValueCodec, failSchema } from './historyRedact.js'
import {
  FORMAT,
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type DecodeOptions,
  type Decoded,
} from './historyTypes.js'
import { stateCodecOf, withEscapes } from './historyValueCodec.js'
import { PortableFiniteNumber, RejectedWhyWire, SegmentWire, WhyWire } from './historyWire.js'

const textEncoder = new TextEncoder()

/** Check UTF-8 byte length and JSON nesting depth before parsing. */
export const validateJsonLimits = (
  json: string,
  options: DecodeOptions,
): Result.Result<void, HistoryDecodeError> => {
  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 0) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'bytes',
        detail: 'maxBytes must be a finite non-negative number',
      }),
    )
  }
  if (!Number.isFinite(options.maxDepth) || options.maxDepth < 0) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'depth',
        detail: 'maxDepth must be a finite non-negative number',
      }),
    )
  }
  if (json.length > options.maxBytes) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'bytes',
        detail: `input length exceeds maxBytes (${options.maxBytes})`,
      }),
    )
  }
  const bytes = textEncoder.encode(json).byteLength
  if (bytes > options.maxBytes) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'bytes',
        detail: `input is ${bytes} bytes, exceeding maxBytes (${options.maxBytes})`,
      }),
    )
  }
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < json.length; i++) {
    const ch = json.charCodeAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (ch === 92) escaped = true
      else if (ch === 34) inString = false
      continue
    }
    if (ch === 34) {
      inString = true
    } else if (ch === 123 || ch === 91) {
      depth++
      if (depth > options.maxDepth) {
        return Result.fail(
          new HistoryDecodeError({
            phase: 'depth',
            detail: `JSON nesting depth exceeds maxDepth (${options.maxDepth})`,
          }),
        )
      }
    } else if (ch === 125 || ch === 93) {
      if (depth > 0) depth--
    }
  }
  return Result.void
}

/** Check whether an expression uses core operators only (no foreign ops, no Opaque nodes). */
export const hasOnlyCoreOps = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => true,
    Path: () => true,
    Call: ({ op, args }) => !Node.isForeign(op) && args.every(hasOnlyCoreOps),
    If: ({ cond, then, otherwise }) =>
      hasOnlyCoreOps(cond) && hasOnlyCoreOps(then) && hasOnlyCoreOps(otherwise),
    Match: ({ on, cases, otherwise }) =>
      hasOnlyCoreOps(on) &&
      cases.every(([, b]) => hasOnlyCoreOps(b)) &&
      Option.match(otherwise, { onNone: () => true, onSome: hasOnlyCoreOps }),
    Opaque: () => false,
    Rows: ({ over, where, value, set }) =>
      hasOnlyCoreOps(Node.rowsSource(over)) &&
      Option.match(where, { onNone: () => true, onSome: hasOnlyCoreOps }) &&
      Option.match(value, { onNone: () => true, onSome: hasOnlyCoreOps }) &&
      set.every(([, e]) => hasOnlyCoreOps(e)),
  })

interface ArmCodecs {
  readonly input: Schema.Codec<unknown, unknown>
  readonly supplied: Schema.Codec<unknown, unknown>
  readonly emitted: Option.Option<Schema.Codec<unknown, unknown>>
}

interface MachineCodecs {
  readonly stateCodec: Schema.Codec<unknown, unknown>
  readonly armCodec: (tag: string) => Result.Result<ArmCodecs, HistorySchemaError>
  readonly historySchema: Schema.Codec<Decoded<AnyMachine>, unknown>
}

const machineCodecsCache = new WeakMap<object, MachineCodecs>()

const PinsSchema = Schema.Struct({
  stateSchema: Schema.String,
  arms: Schema.Record(Schema.String, Schema.Option(Schema.String)),
  foreign: Schema.Record(Schema.String, Schema.Option(Schema.String)),
})

const ModeSchema = Schema.Literals(['host', 'client'])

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
]).pipe(Schema.toTaggedUnion('_tag'))

const RejectedOutcomeSchema = Schema.TaggedStruct('Refused', { why: RejectedWhyWire })

const RecordedEntrySchema = Schema.Union([
  Schema.Struct({ command: SentCommandSchema, outcome: ExactOutcomeSchema }),
  Schema.Struct({ command: RejectedCommandSchema, outcome: RejectedOutcomeSchema }),
])

/** A `Recorded` entry whose shape is checked and whose values are still encoded. */
export type RecordedEntryWire = typeof RecordedEntrySchema.Type

/** One entry of a `Recorded` history as its JSON holds it: its shape is checked, and its values are still encoded. */
export const recordedEntryCodec = /* @__PURE__ */ Schema.toCodecJson(RecordedEntrySchema)

/** A refusal pattern is a wire refusal with each field but the tag optional, so it is derived from `WhyWire`, never listed. */
const WhyPatternSchema = Schema.Union(
  WhyWire.members.map(member =>
    Schema.Struct(
      Object.fromEntries(
        Object.entries(member.fields).map(([name, field]) => [
          name,
          name === '_tag' ? field : Schema.optionalKey(field),
        ]),
      ),
    ),
  ),
)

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

  const emptyStruct = Schema.Struct({})
  const emptyCodec = withEscapes(
    Schema.toCodecJson(emptyStruct) as Schema.Codec<unknown, unknown>,
    emptyStruct.ast,
  )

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
    const inputRes = Option.match(rawArm.inputSchema, {
      onNone: () => Result.succeed(emptyCodec),
      onSome: s =>
        Result.map(buildHistoryValueCodec(s, `${tag}.input`), c =>
          withEscapes(c, SchemaAST.toType(s.ast)),
        ),
    })
    if (Result.isFailure(inputRes)) return Result.fail(inputRes.failure)

    const suppliedRes = Option.match(rawArm.suppliedSchema, {
      onNone: () => Result.succeed(emptyCodec),
      onSome: s =>
        Result.map(buildHistoryValueCodec(s, `${tag}.supplied`), c =>
          withEscapes(c, SchemaAST.toType(s.ast)),
        ),
    })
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
      emittedCodec = Option.some(withEscapes(recBuilt.success, SchemaAST.toType(recSchema.ast)))
    }

    const built: ArmCodecs = {
      input: inputRes.success,
      supplied: suppliedRes.success,
      emitted: emittedCodec,
    }
    armCache.set(tag, built)
    return Result.succeed(built)
  }

  const RawCommandSchema = Schema.Struct({
    _tag: Schema.Literal('Raw'),
    message: Schema.Unknown,
    supplied: Schema.optionalKey(Schema.Unknown),
  })

  const ExpectationSchema = Schema.Union([
    Schema.TaggedStruct('Exact', { outcome: ExactOutcomeSchema }),
    Schema.TaggedStruct('Admitted', {
      predicates: Schema.Array(PortableArtifact),
      emitted: Schema.Option(Schema.Array(Schema.Unknown)),
    }),
    Schema.TaggedStruct('Refused', { pattern: WhyPatternSchema }),
  ]).pipe(Schema.toTaggedUnion('_tag'))

  const WitnessClaimSchema = Schema.Union([
    Schema.TaggedStruct('StateInvariant', {
      at: Schema.Array(SegmentWire),
      origin: Schema.Literals(['Write', 'Selection']),
    }),
    Schema.TaggedStruct('Ensures', { arm: Schema.String }),
    Schema.TaggedStruct('Predicate', { expr: PortableArtifact }),
  ]).pipe(Schema.toTaggedUnion('_tag'))

  const RecordedSchema = Schema.TaggedStruct('Recorded', {
    format: Schema.Literal(FORMAT),
    mode: ModeSchema,
    pins: PinsSchema,
    previous: Schema.Option(Schema.String),
    start: stateCodec,
    entries: Schema.Array(RecordedEntrySchema),
  })

  const AuthoredSchema = Schema.TaggedStruct('Authored', {
    format: Schema.Literal(FORMAT),
    mode: ModeSchema,
    start: stateCodec,
    invariants: Schema.Array(PortableArtifact),
    entries: Schema.Array(
      Schema.Struct({
        command: Schema.Union([SentCommandSchema, RawCommandSchema]),
        expect: ExpectationSchema,
      }),
    ),
  })

  const GeneratedSchema = Schema.TaggedStruct('Generated', {
    format: Schema.Literal(FORMAT),
    mode: ModeSchema,
    pins: PinsSchema,
    seed: PortableFiniteNumber,
    bounds: Schema.Record(Schema.String, PortableFiniteNumber),
    assumptions: Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, PortableFiniteNumber, Schema.Boolean]),
    ),
    start: stateCodec,
    entries: Schema.Array(
      Schema.Struct({
        command: SentCommandSchema,
        outcome: ExactOutcomeSchema,
      }),
    ),
  })

  const WitnessSchema = Schema.TaggedStruct('Witness', {
    format: Schema.Literal(FORMAT),
    mode: ModeSchema,
    pins: PinsSchema,
    claim: WitnessClaimSchema,
    reached: Schema.Boolean,
    start: stateCodec,
    entries: Schema.Array(
      Schema.Struct({
        command: SentCommandSchema,
        outcome: ExactOutcomeSchema,
      }),
    ),
  })

  const historySchema = Schema.Union([
    RecordedSchema,
    AuthoredSchema,
    GeneratedSchema,
    WitnessSchema,
  ]).pipe(Schema.toTaggedUnion('_tag')) as unknown as Schema.Codec<Decoded<AnyMachine>, unknown>

  const entry: MachineCodecs = { stateCodec, armCodec, historySchema }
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
  const node = snapped.node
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
