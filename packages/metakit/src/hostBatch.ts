/**
 * Versioned host batch protocol (`BatchRequestSchema`, `BatchResponse`, `Call`,
 * `Answer`) and an in-process reference `Host` (`inProcessHost`) running
 * expressions, transitions, and machines against MetaKit's reference evaluators.
 */
import { Data, Effect, Match, Option, Result, Schema } from 'effect'
import type { ArtifactLimits } from './artifactLimits.js'
import { resolveLimits } from './artifactWire.js'
import { wireValueSchema, wireValuesEqual } from './hostWire.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { isClientArm, type Machine } from './machineTypes.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import type { Expr } from './path.js'
import { Segment } from './storedPath.js'
import { stepObserved } from './transitionObserve.js'
import type { Transition } from './transitionShape.js'
import { Origin, Refused, Why } from './transitionStep.js'
import { StepOrder } from './writeStepOrder.js'

export const BATCH_PROTOCOL_VERSION = 1 as const

const S = Schema
const obj = S.Struct
const lit = S.Literal
const arr = S.Array
const maxLen = S.isMaxLength
const STRICT_DECODE = { onExcessProperty: 'error' as const }
const ENVELOPE_DEPTH = 6
const MIN_META_STRING = 256
const NonNegativeIndex = S.Int.check(S.isGreaterThanOrEqualTo(0))

const boundedStr = (max: number) => S.String.check(maxLen(max))
const metaStr = (limits: ArtifactLimits) =>
  boundedStr(Math.max(limits.maxStringLength, MIN_META_STRING))
const boundedPath = (limits: ArtifactLimits) =>
  arr(boundedStr(limits.maxStringLength)).check(maxLen(limits.maxDepth))

const boundBatchJson = (raw: unknown, limits: ArtifactLimits): string | undefined => {
  const maxTotal = limits.maxNodes * 16
  const maxDepth = limits.maxDepth + ENVELOPE_DEPTH
  const maxStr = Math.max(limits.maxStringLength, MIN_META_STRING)
  let visited = 0
  const visit = (at: unknown, depth: number): string | undefined => {
    if (++visited > maxTotal) return `batch nodes ${visited} exceeds maxNodes budget ${maxTotal}`
    if (typeof at === 'string') {
      return at.length > maxStr ? `batch string (${at.length}) exceeds ${maxStr}` : undefined
    }
    if (at === null || typeof at !== 'object') return undefined
    if (depth > maxDepth) return `batch depth ${depth} exceeds maxDepth budget ${maxDepth}`
    if (Array.isArray(at)) {
      for (const item of at) {
        const err = visit(item, depth + 1)
        if (err !== undefined) return err
      }
      return undefined
    }
    for (const key of Object.keys(at)) {
      const err =
        visit(key, depth) ?? visit((at as Readonly<Record<string, unknown>>)[key], depth + 1)
      if (err !== undefined) return err
    }
    return undefined
  }
  return visit(raw, 0)
}

export const StepStageSchema = S.Literals([...StepOrder])
export type StepStageWire = Schema.Schema.Type<typeof StepStageSchema>

const refusalOriginSchema = (limits: ArtifactLimits) =>
  S.Union([
    obj({ _tag: lit('Write'), target: boundedPath(limits) }),
    obj({ _tag: lit('Selection'), place: boundedPath(limits) }),
  ]).pipe(S.toTaggedUnion('_tag'))

export const RefusalOriginSchema = refusalOriginSchema(resolveLimits())
export type RefusalOrigin = Schema.Schema.Type<typeof RefusalOriginSchema>

export const UnloadableCodeSchema = S.Literals([
  'version-mismatch',
  'identity-mismatch',
  'runtime-contract-mismatch',
  'unsupported-program',
  'malformed-request',
  'limit-exceeded',
])
export type UnloadableCode = Schema.Schema.Type<typeof UnloadableCodeSchema>

const unloadableReasonSchema = (limits: ArtifactLimits) =>
  obj({ code: UnloadableCodeSchema, detail: metaStr(limits) })

export const UnloadableReasonSchema = unloadableReasonSchema(resolveLimits())
export type UnloadableReason = Schema.Schema.Type<typeof UnloadableReasonSchema>

const wireObservedWriteSchema = (Value: Schema.Codec<unknown, unknown>, limits: ArtifactLimits) => {
  const path = boundedPath(limits)
  const nonEmptyPath = arr(boundedStr(limits.maxStringLength)).check(
    S.isMinLength(1),
    maxLen(limits.maxDepth),
  )
  const field = boundedStr(limits.maxStringLength)
  const key = obj({ field, value: Value })
  return S.Union([
    obj({ kind: lit('path'), path, value: Value }),
    obj({ kind: lit('delete'), path: nonEmptyPath }),
    obj({ kind: lit('membership'), path, value: Value }),
    obj({ kind: lit('keyed-field'), path, key, field, value: Value }),
    obj({ kind: lit('keyed-field-delete'), path, key, field }),
    obj({ kind: lit('keyed-remove'), path, key }),
    obj({ kind: lit('keyed-insert'), path, key, index: NonNegativeIndex, value: Value }),
  ]).pipe(S.toTaggedUnion('kind'))
}

/** Construct the discriminated `Call` union Schema with bounded `WireValue` payloads. */
export const callSchema = (limits?: Partial<ArtifactLimits>) => {
  const Value = wireValueSchema(limits)
  return S.Union([
    obj({ _tag: lit('Expr'), env: Value }),
    obj({ _tag: lit('Step'), state: Value, input: Value, supplied: S.optionalKey(Value) }),
    obj({
      _tag: lit('Machine'),
      state: Value,
      input: Value,
      supplied: S.optionalKey(Value),
      clientOnly: S.optionalKey(S.Boolean),
    }),
  ]).pipe(S.toTaggedUnion('_tag'))
}

export const CallSchema = callSchema()
export type Call = Schema.Schema.Type<typeof CallSchema>

export const callEntrySchema = (limits?: Partial<ArtifactLimits>) => {
  const resolved = resolveLimits(limits)
  return obj({ id: boundedStr(resolved.maxStringLength), call: callSchema(resolved) })
}

export const CallEntrySchema = callEntrySchema()
export type CallEntry = Schema.Schema.Type<typeof CallEntrySchema>

/** Parameterized `BatchRequest` Schema: each host supplies its own `program` codec. */
export const BatchRequestSchema = <P, E = P>(
  program: Schema.Codec<P, E>,
  limits?: Partial<ArtifactLimits>,
) => {
  const l = resolveLimits(limits)
  return obj({
    version: lit(BATCH_PROTOCOL_VERSION),
    identity: metaStr(l),
    program,
    calls: arr(callEntrySchema(l)).check(maxLen(l.maxNodes)),
  })
}

export interface BatchRequest<P> {
  readonly version: typeof BATCH_PROTOCOL_VERSION
  readonly identity: string
  readonly program: P
  readonly calls: ReadonlyArray<CallEntry>
}

/** Construct the discriminated `Answer` union Schema with bounded `WireValue` payloads. */
export const answerSchema = (limits?: Partial<ArtifactLimits>) => {
  const l = resolveLimits(limits)
  const Value = wireValueSchema(l)
  return S.Union([
    obj({ _tag: lit('Value'), value: Value }),
    obj({
      _tag: lit('Stepped'),
      state: Value,
      emitted: arr(Value).check(maxLen(l.maxNodes)),
      writes: arr(wireObservedWriteSchema(Value, l)).check(maxLen(l.maxNodes)),
    }),
    obj({
      _tag: lit('Refused'),
      reason: metaStr(l),
      stage: S.OptionFromNullOr(StepStageSchema),
      place: boundedPath(l),
      origin: S.OptionFromNullOr(refusalOriginSchema(l)),
      detail: metaStr(l),
    }),
    obj({ _tag: lit('Crashed'), detail: metaStr(l) }),
  ]).pipe(S.toTaggedUnion('_tag'))
}

export const AnswerSchema = answerSchema()
export type Answer = Schema.Schema.Type<typeof AnswerSchema>

export const answerEntrySchema = (limits?: Partial<ArtifactLimits>) => {
  const l = resolveLimits(limits)
  return obj({ id: boundedStr(l.maxStringLength), answer: answerSchema(l) })
}

export type AnswerEntry = {
  readonly id: string
  readonly answer: Answer
}

/** Strict top-level `BatchResponse` tagged union (`Loaded` | `Unloadable`). */
export const batchResponseSchema = (limits?: Partial<ArtifactLimits>) => {
  const l = resolveLimits(limits)
  return S.Union([
    obj({
      _tag: lit('Loaded'),
      version: lit(BATCH_PROTOCOL_VERSION),
      answers: arr(answerEntrySchema(l)).check(maxLen(l.maxNodes)),
    }),
    obj({
      _tag: lit('Unloadable'),
      version: lit(BATCH_PROTOCOL_VERSION),
      reasons: arr(unloadableReasonSchema(l)).check(S.isMinLength(1), maxLen(l.maxNodes)),
    }),
  ]).pipe(S.toTaggedUnion('_tag'))
}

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

const mapTransport = <A>(effect: Effect.Effect<A, unknown>): Effect.Effect<A, HostTransportError> =>
  effect.pipe(Effect.mapError(cause => new HostTransportError({ detail: String(cause), cause })))

const decodeBounded = <A, E>(
  makeSchema: (limits: ArtifactLimits) => Schema.Codec<A, E>,
  raw: unknown,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<A, HostTransportError> => {
  const resolved = resolveLimits(limits)
  const err = boundBatchJson(raw, resolved)
  if (err !== undefined) return Effect.fail(new HostTransportError({ detail: err }))
  return mapTransport(S.decodeUnknownEffect(makeSchema(resolved))(raw, STRICT_DECODE))
}

/** Decode a `BatchRequest` strictly (enforcing whole-message bounds, excess properties, and wire limits). */
export const decodeBatchRequest = <P, E = P>(
  program: Schema.Codec<P, E>,
  raw: unknown,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<BatchRequest<P>, HostTransportError> =>
  decodeBounded(l => BatchRequestSchema(program, l), raw, limits)

/** Encode a `BatchRequest` strictly into JSON wire data. */
export const encodeBatchRequest = <P, E = P>(
  program: Schema.Codec<P, E>,
  request: BatchRequest<P>,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<unknown, HostTransportError> =>
  mapTransport(S.encodeEffect(BatchRequestSchema(program, limits))(request, STRICT_DECODE))

/** Decode a `BatchResponse` strictly (enforcing whole-message bounds, excess properties, and wire limits). */
export const decodeBatchResponse = (
  raw: unknown,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<BatchResponse, HostTransportError> =>
  decodeBounded(batchResponseSchema, raw, limits)

/** Encode a `BatchResponse` strictly into JSON wire data. */
export const encodeBatchResponse = (
  response: BatchResponse,
  limits?: Partial<ArtifactLimits>,
): Effect.Effect<unknown, HostTransportError> =>
  mapTransport(S.encodeEffect(batchResponseSchema(limits))(response, STRICT_DECODE))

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
export type InProcessProgram = { readonly foreign?: Node.ForeignImplementations | undefined } & (
  | { readonly _tag: 'Expr'; readonly expr: Expr<never, unknown> }
  | { readonly _tag: 'Transition'; readonly transition: AnyTransition }
  | { readonly _tag: 'Machine'; readonly machine: AnyMachine }
)

const segmentsToStrings = (at: ReadonlyArray<Segment>): ReadonlyArray<string> =>
  at.map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) => (typeof name === 'symbol' ? (name.description ?? '') : name),
      Index: ({ index }) => String(index),
      Key: () => '*',
    }),
  )

const originToWire = (origin: Origin): RefusalOrigin =>
  Origin.$match(origin, {
    Write: ({ target }): RefusalOrigin => ({ _tag: 'Write', target }),
    Selection: ({ place }): RefusalOrigin => ({
      _tag: 'Selection',
      place: segmentsToStrings(place),
    }),
  })

const makeRefused = (
  reason: string,
  stage: Option.Option<StepStageWire>,
  place: ReadonlyArray<string>,
  detail: string,
  origin: Option.Option<RefusalOrigin> = Option.none(),
): Answer => ({ _tag: 'Refused', reason, stage, place, origin, detail })

/** Project a `Transition.Refused` into a structured `Answer.Refused`. */
export const refusedToAnswer = (refused: Refused): Answer => {
  const some = Option.some
  return Why.$match(refused.why, {
    Input: () => makeRefused('input', some('Input'), [], refused.reason),
    Supplied: () => makeRefused('supplied', some('Supplied'), [], refused.reason),
    UnknownMessage: () => makeRefused('unknown-message', some('Input'), [], refused.reason),
    Guard: () => makeRefused('guard', some('Guard'), [], refused.reason),
    GuardRefused: ({ refusal }) =>
      makeRefused(refusal.reason, some('Guard'), [refusal.at], refusal.detail),
    Evaluation: ({ refusal }) =>
      makeRefused(refusal.reason, Option.none(), [refusal.at], refusal.detail),
    Unwritable: ({ target, detail }) => makeRefused('unwritable', some('Writes'), target, detail),
    Invalid: ({ origin, at }) =>
      makeRefused(
        'invalid',
        some('Written'),
        segmentsToStrings(at),
        refused.reason,
        some(originToWire(origin)),
      ),
    Unreadable: ({ stage, at }) =>
      makeRefused('unreadable', some(stage), segmentsToStrings(at), refused.reason),
    Unavailable: ({ stage, at }) =>
      makeRefused('unavailable', some(stage), segmentsToStrings(at), refused.reason),
    Unobservable: ({ at }) =>
      makeRefused('unobservable', some('Written'), segmentsToStrings(at), refused.reason),
  })
}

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

const crashed = (detail: string): Answer => ({ _tag: 'Crashed', detail })

const callMatchesProgram = (program: InProcessProgram, call: Call): boolean =>
  Match.valueTags(call, {
    Expr: () => program._tag === 'Expr',
    Step: () => program._tag === 'Transition',
    Machine: () => program._tag === 'Machine',
  })

const steppedToAnswer = (
  stepped: Result.Result<
    {
      readonly state: unknown
      readonly emitted: ReadonlyArray<unknown>
      readonly writes: ReadonlyArray<unknown>
    },
    Refused
  >,
): Answer =>
  Result.isSuccess(stepped)
    ? {
        _tag: 'Stepped',
        state: stepped.success.state,
        emitted: stepped.success.emitted,
        // cast: `stepObserved` produces valid `ObservedWrite` records matching `wireObservedWriteSchema`.
        writes: stepped.success.writes as Extract<Answer, { readonly _tag: 'Stepped' }>['writes'],
      }
    : refusedToAnswer(stepped.failure)

const executeCall = (program: InProcessProgram, call: Call): Answer => {
  const foreignOpts = program.foreign !== undefined ? { foreign: program.foreign } : undefined
  try {
    return Match.valueTags(call, {
      Expr: ({ env }): Answer => {
        if (program._tag !== 'Expr') return crashed('program is not an Expr')
        const evaluated = evalNode(program.expr.node, env, program.foreign)
        return Node.isRefusal(evaluated)
          ? makeRefused(evaluated.reason, Option.none(), [evaluated.at], evaluated.detail)
          : { _tag: 'Value', value: evaluated }
      },
      Step: ({ state, input, supplied }): Answer =>
        Match.valueTags(program, {
          Transition: ({ transition }) =>
            steppedToAnswer(stepObserved(transition, state, input, supplied, foreignOpts)),
          Expr: () => crashed('program is not a Transition'),
          Machine: () => crashed('program is not a Transition'),
        }),
      Machine: ({ state, input, supplied, clientOnly }): Answer => {
        if (program._tag !== 'Machine') return crashed('program is not a Machine')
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
        return steppedToAnswer(stepObserved(arm, state, read.input, read.supplied, foreignOpts))
      },
    })
  } catch (error) {
    return crashed(error instanceof Error ? error.message : String(error))
  }
}

export interface InProcessHostOptions {
  readonly id?: string | undefined
  readonly expectedIdentity?: string | undefined
}

/** In-process reference `Host` running `Expr`, `Step`, and `Machine` calls against MetaKit's reference evaluators. */
export const inProcessHost = (options?: InProcessHostOptions): Host<InProcessProgram> => ({
  id: options?.id ?? 'metakit/in-process-reference',
  runBatch: request =>
    Effect.sync(() => {
      if (request.version !== BATCH_PROTOCOL_VERSION) {
        return unloadable('version-mismatch', `expected version ${BATCH_PROTOCOL_VERSION}`)
      }
      if (
        options?.expectedIdentity !== undefined &&
        request.identity !== options.expectedIdentity
      ) {
        return unloadable(
          'identity-mismatch',
          `expected "${options.expectedIdentity}", got "${request.identity}"`,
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
            `call "${entry.id}" (${entry.call._tag}) mismatches ${request.program._tag}`,
          )
        }
      }
      return {
        _tag: 'Loaded',
        version: BATCH_PROTOCOL_VERSION,
        answers: request.calls.map(e => ({
          id: e.id,
          answer: executeCall(request.program, e.call),
        })),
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

/** Structural agreement between two `Answer`s; `Refused.detail` is diagnostic and `Crashed` never agrees. */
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
    Crashed: () => false,
  })
