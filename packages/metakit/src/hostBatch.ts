/**
 * Versioned host batch protocol (`BatchRequestSchema`, `BatchResponse`, `Call`,
 * `Answer`) and an in-process reference `Host` (`inProcessHost`) running
 * expressions, transitions, and machines against MetaKit's reference evaluators.
 */
import { Data, Effect, Match, Option, Result, Schema } from 'effect'
import type { ArtifactLimits } from './artifactLimits.js'
import { wireValueSchema, wireValuesEqual } from './hostWire.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { isClientArm, type Machine } from './machineTypes.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import type { Expr } from './path.js'
import { Segment } from './storedPath.js'
import { stepObserved } from './transitionObserve.js'
import { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { Origin, Refused, Why } from './transitionStep.js'
import { StepOrder } from './writeStepOrder.js'

export const BATCH_PROTOCOL_VERSION = 1 as const

const STRICT_DECODE = { onExcessProperty: 'error' as const }

export const StepStageSchema = Schema.Literals([...StepOrder])
export type StepStageWire = Schema.Schema.Type<typeof StepStageSchema>

export const RefusalOriginSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal('Write'),
    target: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    _tag: Schema.Literal('Selection'),
    place: Schema.Array(Schema.String),
  }),
]).pipe(Schema.toTaggedUnion('_tag'))
export type RefusalOrigin = Schema.Schema.Type<typeof RefusalOriginSchema>

export const UnloadableCodeSchema = Schema.Literals([
  'version-mismatch',
  'identity-mismatch',
  'runtime-contract-mismatch',
  'unsupported-program',
  'malformed-request',
  'limit-exceeded',
])
export type UnloadableCode = Schema.Schema.Type<typeof UnloadableCodeSchema>

export const UnloadableReasonSchema = Schema.Struct({
  code: UnloadableCodeSchema,
  detail: Schema.String,
})
export type UnloadableReason = Schema.Schema.Type<typeof UnloadableReasonSchema>

/** Construct the discriminated `Call` union Schema with bounded `WireValue` payloads. */
export const callSchema = (limits?: Partial<ArtifactLimits>) => {
  const Value = wireValueSchema(limits)
  return Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal('Expr'),
      env: Value,
    }),
    Schema.Struct({
      _tag: Schema.Literal('Step'),
      state: Value,
      input: Value,
      supplied: Schema.optionalKey(Value),
    }),
    Schema.Struct({
      _tag: Schema.Literal('Machine'),
      state: Value,
      input: Value,
      supplied: Schema.optionalKey(Value),
      clientOnly: Schema.optionalKey(Schema.Boolean),
    }),
  ]).pipe(Schema.toTaggedUnion('_tag'))
}

export const CallSchema = callSchema()
export type Call = Schema.Schema.Type<typeof CallSchema>

export const callEntrySchema = (limits?: Partial<ArtifactLimits>) =>
  Schema.Struct({
    id: Schema.String,
    call: callSchema(limits),
  })

export const CallEntrySchema = callEntrySchema()
export type CallEntry = Schema.Schema.Type<typeof CallEntrySchema>

/**
 * Parameterized `BatchRequest` Schema: each host supplies its own `program`
 * codec (JS source string, canonical bundle object, or binary payload) so the
 * program is validated directly at the boundary without double-encoding.
 */
export const BatchRequestSchema = <P, E = P>(
  program: Schema.Codec<P, E>,
  limits?: Partial<ArtifactLimits>,
) =>
  Schema.Struct({
    version: Schema.Literal(BATCH_PROTOCOL_VERSION),
    identity: Schema.String,
    program,
    calls: Schema.Array(callEntrySchema(limits)),
  })

export interface BatchRequest<P> {
  readonly version: typeof BATCH_PROTOCOL_VERSION
  readonly identity: string
  readonly program: P
  readonly calls: ReadonlyArray<CallEntry>
}

/** Construct the discriminated `Answer` union Schema with bounded `WireValue` payloads. */
export const answerSchema = (limits?: Partial<ArtifactLimits>) => {
  const Value = wireValueSchema(limits)
  return Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal('Value'),
      value: Value,
    }),
    Schema.Struct({
      _tag: Schema.Literal('Stepped'),
      state: Value,
      emitted: Schema.Array(Value),
      writes: Schema.Array(ObservedWrite),
    }),
    Schema.Struct({
      _tag: Schema.Literal('Refused'),
      reason: Schema.String,
      stage: Schema.OptionFromNullOr(StepStageSchema),
      place: Schema.Array(Schema.String),
      origin: Schema.OptionFromNullOr(RefusalOriginSchema),
      detail: Schema.String,
    }),
    Schema.Struct({
      _tag: Schema.Literal('Crashed'),
      detail: Schema.String,
    }),
  ]).pipe(Schema.toTaggedUnion('_tag'))
}

export const AnswerSchema = answerSchema()
export type Answer = Schema.Schema.Type<typeof AnswerSchema>

export const answerEntrySchema = (limits?: Partial<ArtifactLimits>) =>
  Schema.Struct({
    id: Schema.String,
    answer: answerSchema(limits),
  })

export type AnswerEntry = {
  readonly id: string
  readonly answer: Answer
}

/**
 * Strict top-level `BatchResponse` tagged union (`Loaded` | `Unloadable`).
 * Decoding with `{ onExcessProperty: 'error' }` rejects mixed whole-batch and
 * per-call outcomes at the Schema boundary.
 */
export const batchResponseSchema = (limits?: Partial<ArtifactLimits>) =>
  Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal('Loaded'),
      version: Schema.Literal(BATCH_PROTOCOL_VERSION),
      answers: Schema.Array(answerEntrySchema(limits)),
    }),
    Schema.Struct({
      _tag: Schema.Literal('Unloadable'),
      version: Schema.Literal(BATCH_PROTOCOL_VERSION),
      reasons: Schema.Array(UnloadableReasonSchema).check(Schema.isMinLength(1)),
    }),
  ]).pipe(Schema.toTaggedUnion('_tag'))

export const BatchResponseSchema = batchResponseSchema()
export type BatchResponse = Schema.Schema.Type<typeof BatchResponseSchema>

/** Transport or protocol-boundary failure when talking to a `Host`. */
export class HostTransportError extends Data.TaggedError('HostTransportError')<{
  readonly detail: string
  readonly cause?: unknown
}> {
  override get message(): string {
    return this.detail
  }
}

/** Decode a `BatchRequest` strictly (rejecting excess properties and wire limit violations). */
export const decodeBatchRequest = <P, E = P>(
  program: Schema.Codec<P, E>,
  raw: unknown,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<BatchRequest<P>, HostTransportError> =>
  Schema.decodeUnknownEffect(BatchRequestSchema(program, limits))(raw, STRICT_DECODE).pipe(
    Effect.mapError(cause => new HostTransportError({ detail: String(cause), cause })),
  )

/** Encode a `BatchRequest` strictly into JSON wire data. */
export const encodeBatchRequest = <P, E = P>(
  program: Schema.Codec<P, E>,
  request: BatchRequest<P>,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<unknown, HostTransportError> =>
  Schema.encodeEffect(BatchRequestSchema(program, limits))(request).pipe(
    Effect.mapError(cause => new HostTransportError({ detail: String(cause), cause })),
  )

/** Decode a `BatchResponse` strictly (rejecting excess properties and wire limit violations). */
export const decodeBatchResponse = (
  raw: unknown,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<BatchResponse, HostTransportError> =>
  Schema.decodeUnknownEffect(batchResponseSchema(limits))(raw, STRICT_DECODE).pipe(
    Effect.mapError(cause => new HostTransportError({ detail: String(cause), cause })),
  )

/** Encode a `BatchResponse` strictly into JSON wire data. */
export const encodeBatchResponse = (
  response: BatchResponse,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<unknown, HostTransportError> =>
  Schema.encodeEffect(batchResponseSchema(limits))(response).pipe(
    Effect.mapError(cause => new HostTransportError({ detail: String(cause), cause })),
  )

/** A host that executes a batch of calls against one program. */
export interface Host<P> {
  readonly id: string
  readonly runBatch: (request: BatchRequest<P>) => Effect.Effect<BatchResponse, HostTransportError>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Transition is invariant in State
type AnyTransition = Transition<any, any, any, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Machine is invariant in State
type AnyMachine = Machine<any, Readonly<Record<string, unknown>>>

/** Program input accepted by `inProcessHost`. */
export type InProcessProgram =
  | {
      readonly _tag: 'Expr'
      readonly expr: Expr<never, unknown>
      readonly foreign?: Node.ForeignImplementations | undefined
    }
  | {
      readonly _tag: 'Transition'
      readonly transition: AnyTransition
      readonly foreign?: Node.ForeignImplementations | undefined
    }
  | {
      readonly _tag: 'Machine'
      readonly machine: AnyMachine
      readonly foreign?: Node.ForeignImplementations | undefined
    }

const segmentToString = (segment: Segment): string =>
  Segment.$match(segment, {
    Field: ({ name }) => (typeof name === 'symbol' ? (name.description ?? '') : name),
    Index: ({ index }) => String(index),
    Key: () => '*',
  })

const segmentsToStrings = (at: ReadonlyArray<Segment>): ReadonlyArray<string> =>
  at.map(segmentToString)

const originToWire = (origin: Origin): RefusalOrigin =>
  Origin.$match(origin, {
    Write: ({ target }): RefusalOrigin => ({ _tag: 'Write', target }),
    Selection: ({ place }): RefusalOrigin => ({
      _tag: 'Selection',
      place: segmentsToStrings(place),
    }),
  })

const nodeRefusalToAnswer = (refusal: Node.Refusal): Answer => ({
  _tag: 'Refused',
  reason: refusal.reason,
  stage: Option.none(),
  place: [refusal.at],
  origin: Option.none(),
  detail: refusal.detail,
})

const makeRefused = (
  reason: string,
  stage: Option.Option<StepStageWire>,
  place: ReadonlyArray<string>,
  origin: Option.Option<RefusalOrigin>,
  detail: string,
): Answer => ({
  _tag: 'Refused',
  reason,
  stage,
  place,
  origin,
  detail,
})

/** Project a `Transition.Refused` into a structured `Answer.Refused`. */
export const refusedToAnswer = (refused: Refused): Answer =>
  Why.$match(refused.why, {
    Input: () => makeRefused('input', Option.some('Input'), [], Option.none(), refused.reason),
    Supplied: () =>
      makeRefused('supplied', Option.some('Supplied'), [], Option.none(), refused.reason),
    UnknownMessage: () =>
      makeRefused('unknown-message', Option.some('Input'), [], Option.none(), refused.reason),
    Guard: () => makeRefused('guard', Option.some('Guard'), [], Option.none(), refused.reason),
    GuardRefused: ({ refusal }) =>
      makeRefused(
        refusal.reason,
        Option.some('Guard'),
        [refusal.at],
        Option.none(),
        refusal.detail,
      ),
    Evaluation: ({ refusal }) =>
      makeRefused(refusal.reason, Option.none(), [refusal.at], Option.none(), refusal.detail),
    Unwritable: ({ target, detail }) =>
      makeRefused('unwritable', Option.some('Writes'), target, Option.none(), detail),
    Invalid: ({ origin, at }) =>
      makeRefused(
        'invalid',
        Option.some('Written'),
        segmentsToStrings(at),
        Option.some(originToWire(origin)),
        refused.reason,
      ),
    Unreadable: ({ stage, at }) =>
      makeRefused(
        'unreadable',
        Option.some(stage),
        segmentsToStrings(at),
        Option.none(),
        refused.reason,
      ),
    Unavailable: ({ stage, at }) =>
      makeRefused(
        'unavailable',
        Option.some(stage),
        segmentsToStrings(at),
        Option.none(),
        refused.reason,
      ),
    Unobservable: ({ at }) =>
      makeRefused(
        'unobservable',
        Option.some('Written'),
        segmentsToStrings(at),
        Option.none(),
        refused.reason,
      ),
  })

const messageWhyToRefused = (why: MessageWhy): Refused =>
  new Refused({
    why: Match.valueTags(why, {
      Supplied: () => Why.Supplied(),
      Input: () => Why.Input(),
      UnknownMessage: ({ tag }) => Why.UnknownMessage({ tag }),
      Unreadable: ({ stage, kind }) => Why.Unreadable({ stage, at: [], kind }),
    }),
  })

const unloadable = (code: UnloadableCode, detail: string): BatchResponse => ({
  _tag: 'Unloadable',
  version: BATCH_PROTOCOL_VERSION,
  reasons: [{ code, detail }],
})

const callMatchesProgram = (program: InProcessProgram, call: Call): boolean =>
  Match.valueTags(call, {
    Expr: () => program._tag === 'Expr',
    Step: () => program._tag === 'Transition',
    Machine: () => program._tag === 'Machine',
  })

const executeCall = (program: InProcessProgram, call: Call): Answer => {
  try {
    return Match.valueTags(call, {
      Expr: ({ env }): Answer => {
        if (program._tag !== 'Expr') {
          return { _tag: 'Crashed', detail: 'program is not an Expr' }
        }
        const evaluated = evalNode(program.expr.node, env, program.foreign)
        return Node.isRefusal(evaluated)
          ? nodeRefusalToAnswer(evaluated)
          : { _tag: 'Value', value: evaluated }
      },
      Step: ({ state, input, supplied }): Answer => {
        if (program._tag !== 'Transition') {
          return { _tag: 'Crashed', detail: 'program is not a Transition' }
        }
        const options = program.foreign !== undefined ? { foreign: program.foreign } : undefined
        const stepped = stepObserved(program.transition, state, input, supplied, options)
        return Result.isSuccess(stepped)
          ? {
              _tag: 'Stepped',
              state: stepped.success.state,
              emitted: stepped.success.emitted,
              writes: stepped.success.writes,
            }
          : refusedToAnswer(stepped.failure)
      },
      Machine: ({ state, input, supplied, clientOnly }): Answer => {
        if (program._tag !== 'Machine') {
          return { _tag: 'Crashed', detail: 'program is not a Machine' }
        }
        const options = {
          ...(supplied !== undefined ? { supplied } : {}),
          ...(program.foreign !== undefined ? { foreign: program.foreign } : {}),
        }
        const read = dispatched(
          program.machine.transitions,
          input,
          options,
          arm => clientOnly !== true || isClientArm(arm),
        )
        if (!read.ok) return refusedToAnswer(messageWhyToRefused(read.why))
        // cast: an arm of a machine is a transition over the machine's state
        const arm = read.arm as AnyTransition
        const stepOptions = program.foreign !== undefined ? { foreign: program.foreign } : undefined
        const stepped = stepObserved(arm, state, read.input, read.supplied, stepOptions)
        return Result.isSuccess(stepped)
          ? {
              _tag: 'Stepped',
              state: stepped.success.state,
              emitted: stepped.success.emitted,
              writes: stepped.success.writes,
            }
          : refusedToAnswer(stepped.failure)
      },
    })
  } catch (error) {
    return {
      _tag: 'Crashed',
      detail: error instanceof Error ? error.message : String(error),
    }
  }
}

export interface InProcessHostOptions {
  readonly id?: string | undefined
  readonly expectedIdentity?: string | undefined
}

/**
 * In-process reference `Host` running `Expr`, `Step`, and `Machine` calls
 * against MetaKit's reference evaluators (`evalNode` and `stepObserved`).
 */
export const inProcessHost = (options?: InProcessHostOptions): Host<InProcessProgram> => ({
  id: options?.id ?? 'metakit/in-process-reference',
  runBatch: request =>
    Effect.sync(() => {
      if (request.version !== BATCH_PROTOCOL_VERSION) {
        return unloadable(
          'version-mismatch',
          `expected batch protocol version ${BATCH_PROTOCOL_VERSION}, got ${String(request.version)}`,
        )
      }
      if (
        options?.expectedIdentity !== undefined &&
        request.identity !== options.expectedIdentity
      ) {
        return unloadable(
          'identity-mismatch',
          `expected identity "${options.expectedIdentity}", got "${request.identity}"`,
        )
      }
      const seenIds = new Set<string>()
      for (const entry of request.calls) {
        if (seenIds.has(entry.id)) {
          return unloadable('malformed-request', `duplicate call id "${entry.id}"`)
        }
        seenIds.add(entry.id)
        if (!callMatchesProgram(request.program, entry.call)) {
          return unloadable(
            'unsupported-program',
            `call "${entry.id}" (${entry.call._tag}) does not match program (${request.program._tag})`,
          )
        }
      }
      const answers: Array<AnswerEntry> = []
      for (const entry of request.calls) {
        answers.push({ id: entry.id, answer: executeCall(request.program, entry.call) })
      }
      return {
        _tag: 'Loaded',
        version: BATCH_PROTOCOL_VERSION,
        answers,
      }
    }),
})

const optionEqual = <A>(
  a: Option.Option<A>,
  b: Option.Option<A>,
  eq: (left: A, right: A) => boolean,
): boolean =>
  Option.match(a, {
    onNone: () => Option.isNone(b),
    onSome: left => Option.isSome(b) && eq(left, b.value),
  })

const stringArrayEqual = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

const originEqual = (a: RefusalOrigin, b: RefusalOrigin): boolean =>
  Match.valueTags(a, {
    Write: ({ target }) => b._tag === 'Write' && stringArrayEqual(target, b.target),
    Selection: ({ place }) => b._tag === 'Selection' && stringArrayEqual(place, b.place),
  })

/**
 * Structural agreement between two `Answer`s: compares `Value` and `Stepped`
 * via `wireValuesEqual`, compares `Refused` strictly on `reason`, `stage`,
 * `place`, and `origin` while treating `detail` prose as diagnostic.
 */
export const answersAgree = (expected: Answer, actual: Answer): boolean =>
  Match.valueTags(expected, {
    Value: ({ value }) => actual._tag === 'Value' && wireValuesEqual(value, actual.value),
    Stepped: ({ state, emitted, writes }) =>
      actual._tag === 'Stepped' &&
      wireValuesEqual(state, actual.state) &&
      wireValuesEqual(emitted, actual.emitted) &&
      wireValuesEqual(writes, actual.writes),
    Refused: ({ reason, stage, place, origin }) =>
      actual._tag === 'Refused' &&
      reason === actual.reason &&
      optionEqual(stage, actual.stage, (l, r) => l === r) &&
      stringArrayEqual(place, actual.place) &&
      optionEqual(origin, actual.origin, originEqual),
    Crashed: () => actual._tag === 'Crashed',
  })
