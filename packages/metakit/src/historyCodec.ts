/**
 * Unified history decoding (`decode`), `History.schema(machine)`, and
 * re-exports of encoding/hashing helpers.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST, SchemaGetter, SchemaIssue } from 'effect'
import { decodeExpr, decodeForSchema } from './artifactDecode.js'
import { emptyRegistry } from './artifactRegistry.js'
import type { Expr } from './path.js'
import { collectRedactedPaths, nodeReadsRedacted } from './redactedFlow.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { encodeValue } from './historyEncode.js'
import { entryDecoders } from './historyEntryDecode.js'
import { unescapeWireValue } from './historyEscape.js'
import { getMachineCodecs, postRedactedPaths, validateJsonLimits } from './historySchema.js'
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
  isPatternStopped,
  sameSegments,
  stopWirePlaceAtRedacted,
  type WhyPattern,
} from './historyWire.js'
import { commandHasRedacted, snapshotJsonInput } from './historyWitness.js'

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
      const hit = nodeReadsRedacted(expr.node, stateRedacted)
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
      const hit = nodeReadsRedacted(expr.node, postRedactedPaths(machine, armTag))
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
    const { checkArmAllowed, decodeSent, decodeEmittedList, decodeOutcome, decodeRecorded } =
      yield* entryDecoders(machine)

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
