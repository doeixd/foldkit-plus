/**
 * Unified history decoding (`decode`), `History.schema(machine)`, and
 * re-exports of encoding/hashing helpers.
 */
import { nodeOf } from './term.js'
import {
  Effect,
  Match,
  Option,
  Result,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
  Struct,
} from 'effect'
import { decodeExpr, decodeForSchema } from './artifactDecode.js'
import { emptyRegistry } from './artifactRegistry.js'
import type { Expr } from './path.js'
import { collectRedactedPaths, nodeReadsRedacted } from './redactedFlow.js'
import type { Transition } from './transitionShape.js'
import { encodeValue } from './historyEncode.js'
import { refusedText } from './historyMember.js'
import { entryDecoders } from './historyEntryDecode.js'
import { unescapeWireValue } from './historyEscape.js'
import { rawTag } from './historyRawArm.js'
import {
  getMachineCodecs,
  postRedactedPaths,
  ExactEntrySchema,
  RecordedEntrySchema,
} from './historySchema.js'
import { takeHistory, takeHistoryText } from './historyTake.js'
import {
  readFormats,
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
  PortableFiniteNumber,
  SegmentWire,
  WhyWire,
  isPatternStopped,
  sameSegments,
  stopWirePlaceAtRedacted,
} from './historyWire.js'
import { commandHasRedacted } from './historyWitness.js'

export { encode, encodeValue, hash, hashAny } from './historyEncode.js'

const decodeCoreStateExpr = (
  machine: AnyMachine,
  raw: unknown,
): Effect.Effect<Expr<any, boolean | null>, HistoryDecodeError> =>
  decodeForSchema(raw, {
    schema: machine.stateSchema as Schema.Top,
    registry: emptyRegistry,
    allowlist: { foreign: [] },
    result: Schema.NullOr(Schema.Boolean),
  }).pipe(
    Effect.mapError(err => new HistoryDecodeError({ phase: 'expr', detail: String(err) })),
    Effect.flatMap(expr => {
      const stateRedacted = collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), [])
      const hit = nodeReadsRedacted(nodeOf(expr), stateRedacted)
      return Option.isSome(hit)
        ? Effect.fail(
            new HistoryDecodeError({
              phase: 'expr',
              detail: `state expression cannot read redacted place "${hit.value.join('.')}"`,
            }),
          )
        : Effect.succeed(expr as Expr<any, boolean | null>)
    }),
  )

const decodeCorePostExpr = (
  machine: AnyMachine,
  armTag: Option.Option<string>,
  raw: unknown,
): Effect.Effect<Expr<any, boolean | null>, HistoryDecodeError> => {
  const arm =
    Option.isSome(armTag) && Object.hasOwn(machine.transitions, armTag.value)
      ? (machine.transitions[armTag.value] as Transition<unknown, unknown, unknown, unknown>)
      : undefined
  const env = {
    state: machine.stateSchema as Schema.Top,
    next: machine.stateSchema as Schema.Top,
    input:
      arm !== undefined && Option.isSome(arm.inputSchema)
        ? (arm.inputSchema.value as Schema.Top)
        : (Schema.Struct({}) as Schema.Top),
    supplied:
      arm !== undefined && Option.isSome(arm.suppliedSchema)
        ? (arm.suppliedSchema.value as Schema.Top)
        : (Schema.Struct({}) as Schema.Top),
  }
  return decodeExpr(raw, {
    env,
    registry: emptyRegistry,
    allowlist: { foreign: [] },
    result: Schema.NullOr(Schema.Boolean),
  }).pipe(
    Effect.mapError(err => new HistoryDecodeError({ phase: 'expr', detail: String(err) })),
    Effect.flatMap(expr => {
      const hit = nodeReadsRedacted(nodeOf(expr), postRedactedPaths(machine, armTag))
      return Option.isSome(hit)
        ? Effect.fail(
            new HistoryDecodeError({
              phase: 'expr',
              detail: `post expression cannot read redacted place "${hit.value.join('.')}"`,
            }),
          )
        : Effect.succeed(expr as Expr<any, boolean | null>)
    }),
  )
}

const PinsSchema = Schema.Struct({
  stateSchema: Schema.String,
  arms: Schema.Record(Schema.String, Schema.Option(Schema.String)),
  foreign: Schema.Record(Schema.String, Schema.Option(Schema.String)),
})

const header = { format: Schema.Literals(readFormats), mode: Schema.Literals(['host', 'client']) }
const pinned = { ...header, pins: PinsSchema }
const ExactEntries = Schema.Array(ExactEntrySchema)

/** A refusal pattern is a wire refusal with each field but the tag optional, so it is derived from `WhyWire`, never listed. */
const WhyPatternSchema = Schema.Union(
  WhyWire.members.map(member =>
    Schema.Struct(Struct.mapOmit(member.fields, ['_tag'], Schema.optionalKey)),
  ),
)

const RawCommandSchema = Schema.Struct({
  _tag: Schema.Literal('Raw'),
  message: Schema.Unknown,
  supplied: Schema.optionalKey(Schema.Unknown),
})

// An expression is left as it came: its own decoder reads it, and says what it refuses and what to do.
const ExprWire = Schema.Unknown

const ExpectationSchema = Schema.Union([
  Schema.TaggedStruct('Exact', { outcome: ExactEntrySchema.fields.outcome }),
  Schema.TaggedStruct('Admitted', {
    predicates: Schema.Array(ExprWire),
    emitted: Schema.Option(Schema.Array(Schema.Unknown)),
  }),
  Schema.TaggedStruct('Refused', { pattern: WhyPatternSchema }),
])

const WitnessClaimSchema = Schema.Union([
  Schema.TaggedStruct('StateInvariant', {
    at: Schema.Array(SegmentWire),
    origin: Schema.Literals(['Write', 'Selection']),
  }),
  Schema.TaggedStruct('Ensures', { arm: Schema.String }),
  Schema.TaggedStruct('Predicate', { expr: ExprWire }),
])

const buildEnvelope = (stateCodec: Schema.Codec<unknown, unknown>) => {
  const RecordedSchema = Schema.TaggedStruct('Recorded', {
    ...pinned,
    previous: Schema.Option(Schema.String),
    start: stateCodec,
    entries: Schema.Array(RecordedEntrySchema),
  })

  const AuthoredSchema = Schema.TaggedStruct('Authored', {
    ...header,
    start: stateCodec,
    invariants: Schema.Array(ExprWire),
    entries: Schema.Array(
      Schema.Struct({
        command: Schema.Union([ExactEntrySchema.fields.command, RawCommandSchema]),
        expect: ExpectationSchema,
      }),
    ),
  })

  const GeneratedSchema = Schema.TaggedStruct('Generated', {
    ...pinned,
    seed: PortableFiniteNumber,
    bounds: Schema.Record(Schema.String, PortableFiniteNumber),
    assumptions: Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, PortableFiniteNumber, Schema.Boolean]),
    ),
    start: stateCodec,
    entries: ExactEntries,
  })

  const WitnessSchema = Schema.TaggedStruct('Witness', {
    ...pinned,
    claim: WitnessClaimSchema,
    reached: Schema.Boolean,
    start: stateCodec,
    entries: ExactEntries,
  })

  return Schema.toCodecJson(
    Schema.Union([RecordedSchema, AuthoredSchema, GeneratedSchema, WitnessSchema]),
  )
}

// Only the start value varies by machine. Every decode still checks that machine's secret flow and arms.
const envelopes = new WeakMap<Schema.Codec<unknown, unknown>, ReturnType<typeof buildEnvelope>>() // state: one wire codec per live state codec

const envelopeFor = (stateCodec: Schema.Codec<unknown, unknown>) => {
  const cached = envelopes.get(stateCodec)
  if (cached !== undefined) return cached
  const built = buildEnvelope(stateCodec)
  envelopes.set(stateCodec, built)
  return built
}

/**
 * Decode the copy `takeHistory` or `takeHistoryText` made, whose format is
 * checked, into a validated `Decoded<M>`. Shared single pipeline used by both
 * `History.decode` and `History.schema(M)`.
 */
const decodeTaken = <M extends AnyMachine>(
  machine: M,
  copy: unknown,
): Effect.Effect<Decoded<M>, HistoryDecodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const jsonSchema = envelopeFor(codecs.stateCodec)
    const wire = yield* Schema.decodeUnknownEffect(jsonSchema)(copy, {
      onExcessProperty: 'error',
    }).pipe(
      Effect.mapError(
        error =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: refusedText('history does not match schema', error),
          }),
      ),
    )

    const stateAst = machine.stateSchema.ast
    const { checkArmAllowed, decodeSent, decodeEmittedList, decodeOutcome, decodeRecorded } =
      yield* entryDecoders(machine)
    const decodeExact = (h: Extract<typeof wire, { readonly _tag: 'Generated' | 'Witness' }>) =>
      Effect.forEach(h.entries, (e, i) =>
        Effect.all({
          command: decodeSent(e.command, h.mode, i),
          outcome: decodeOutcome(e.outcome, Option.some(e.command.arm), i, false),
        }),
      )

    const result = yield* Match.valueTags(wire, {
      Recorded: h =>
        Effect.gen(function* () {
          const entries = yield* Effect.forEach(h.entries, (e, i) => decodeRecorded(e, h.mode, i))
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
            // The predicates of a raw command are of any input; what its step emits is of the arm it reaches.
            const { command, armTag, emitTag } = yield* Match.valueTags(e.command, {
              Sent: cmd =>
                Effect.map(decodeSent(cmd, h.mode, i), decoded => ({
                  command: decoded,
                  armTag: Option.some(cmd.arm),
                  emitTag: Option.some(cmd.arm),
                })),
              Raw: cmd =>
                Effect.gen(function* () {
                  const message = yield* Effect.fromResult(unescapeWireValue(cmd.message))
                  const supplied =
                    cmd.supplied === undefined
                      ? undefined
                      : yield* Effect.fromResult(unescapeWireValue(cmd.supplied))
                  const raw = {
                    _tag: 'Raw' as const,
                    message,
                    ...(supplied === undefined ? {} : { supplied }),
                  }
                  return {
                    command: raw,
                    armTag: Option.none<string>(),
                    emitTag: rawTag(machine, h.mode, raw),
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
                Effect.map(decodeOutcome(outcome, emitTag, i, command._tag === 'Raw'), o => ({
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
                          emitTag,
                          emitted.value,
                          i,
                          'expected emitted record',
                        ),
                      )
                    : emitted
                  return { _tag: 'Admitted' as const, predicates: decPreds, emitted: decEmitted }
                }),
              Refused: ({ pattern }) => {
                if (!isPatternStopped(pattern, stateAst)) {
                  return Effect.fail(
                    new HistoryDecodeError({
                      phase: 'schema',
                      detail: `entry ${i}: refusal pattern place is not stopped at redacted boundary`,
                    }),
                  )
                }
                return Effect.succeed<Expectation<AnyMachine>>({
                  _tag: 'Refused',
                  pattern,
                })
              },
            })
            entries.push({ command, expect })
          }
          return { ...h, invariants, entries }
        }),
      Generated: h => decodeExact(h).pipe(Effect.map(entries => ({ ...h, entries }))),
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
          const entries = yield* decodeExact(h)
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
  Effect.suspend(() => Effect.fromResult(takeHistoryText(json, options))).pipe(
    Effect.flatMap(copy => decodeTaken(machine, copy)),
  )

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
        Effect.fromResult(takeHistory(wire)).pipe(
          Effect.flatMap(copy => decodeTaken(machine, copy)),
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
