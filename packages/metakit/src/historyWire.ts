/**
 * Wire Schemas and converters for `Segment`, `Origin`, and `Why`.
 *
 * Runtime refusal types stay Schema-free in `transitionStep.ts` and
 * `storedPath.ts`; this module owns their portable wire representations and
 * guarantees that no prose leaks into storage and no place passes through a
 * `Schema.Redacted` ancestor.
 */
import { Match, Option, Result, Schema, SchemaAST } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { Segment } from './storedPath.js'
import { CheckingStages, StepOrder, type CheckingStage } from './writeStepOrder.js'
import { RefusalReasons } from './refusalReasons.js'
import { Origin, Why } from './transitionStep.js'
import { UnrecordableError, type RejectedWhy } from './historyTypes.js'
import {
  holdsObject,
  isRedactedBranch,
  stepAstElement,
  stepAstField,
  stopStringPathAtRedacted,
} from './redactedFlow.js'

// Where a place stops at a redacted ancestor is `redactedFlow.ts`'s one answer.
export { stopStringPathAtRedacted }

/** Finite JSON number refusing `-0` (matches key and hash portability). */
export const PortableFiniteNumber = Schema.Finite.check(
  Schema.makeFilter(n => (!Object.is(n, -0) ? undefined : 'negative zero (-0) is not portable')),
)

const WireKeyJson: Schema.Codec<unknown, unknown> = Schema.suspend(() =>
  Schema.Union([
    Schema.String,
    PortableFiniteNumber,
    Schema.Boolean,
    Schema.Null,
    Schema.Array(WireKeyJson),
    Schema.Record(Schema.String, WireKeyJson),
  ]),
)

/** Wire Schema for a stored path segment (`Field`, `SymbolField`, `Index`, `Key`). */
export const SegmentWire = Schema.Union([
  Schema.TaggedStruct('Field', { name: Schema.String }),
  Schema.TaggedStruct('SymbolField', { key: Schema.String }),
  Schema.TaggedStruct('Index', { index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  Schema.TaggedStruct('Key', { key: WireKeyJson }),
]).pipe(Schema.toTaggedUnion('_tag'))

export type SegmentWire = Schema.Schema.Type<typeof SegmentWire>

/** Wire Schema for a check failure's `Origin`. */
export const OriginWire = Schema.Union([
  Schema.TaggedStruct('Write', { target: Schema.Array(Schema.String) }),
  Schema.TaggedStruct('Selection', { place: Schema.Array(SegmentWire) }),
]).pipe(Schema.toTaggedUnion('_tag'))

export type OriginWire = Schema.Schema.Type<typeof OriginWire>

const RefusalReasonSchema = Schema.Literals(RefusalReasons)

const CheckingStageSchema = Schema.Literals(CheckingStages)

/** The stages that run first, before a state is read: a refusal there carries no place. */
const StepOneStages = [StepOrder[0], StepOrder[1]] as const satisfies ReadonlyArray<CheckingStage>
type StepOneStage = (typeof StepOneStages)[number]
const StepOneStageSchema = Schema.Literals(StepOneStages)

const isStepOneStage = (stage: CheckingStage): stage is StepOneStage =>
  StepOneStages.some(each => each === stage)

/** The refusals no wire carries: an observed step's, which is never recorded. */
type Unrecordable = 'Unobservable'

/**
 * Wire Schema for a step refusal's compared fields (never carries prose).
 * The assertions below it make a variant added to `Why` a compile error here
 * until it has a member, or is listed as `Unrecordable`.
 */
export const WhyWire = Schema.Union([
  Schema.TaggedStruct('Input', {}),
  Schema.TaggedStruct('Supplied', {}),
  Schema.TaggedStruct('State', { at: Schema.Array(SegmentWire) }),
  Schema.TaggedStruct('UnknownMessage', {}),
  Schema.TaggedStruct('Guard', { answer: Schema.Union([Schema.Literal(false), Schema.Null]) }),
  Schema.TaggedStruct('GuardRefused', { reason: RefusalReasonSchema, at: Schema.String }),
  Schema.TaggedStruct('Evaluation', { reason: RefusalReasonSchema, at: Schema.String }),
  Schema.TaggedStruct('Unwritable', { target: Schema.Array(Schema.String) }),
  Schema.TaggedStruct('Invalid', { at: Schema.Array(SegmentWire), origin: OriginWire }),
  Schema.TaggedStruct('Unreadable', { stage: CheckingStageSchema, at: Schema.Array(SegmentWire) }),
  Schema.TaggedStruct('Unavailable', { stage: CheckingStageSchema, at: Schema.Array(SegmentWire) }),
]).pipe(Schema.toTaggedUnion('_tag'))

export type WhyWire = Schema.Schema.Type<typeof WhyWire>

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T

/** The stage a variant of `T` carries, or `never` when it has none. */
type StageOf<T> = T extends { readonly stage: infer S } ? S : never

// A variant of `Why` with no wire member, or a wire member of no `Why` variant.
export type WireCoversWhy = Assert<Same<WhyWire['_tag'], Exclude<Why['_tag'], Unrecordable>>>
// The wire's stage names are the step's own, for each variant that carries one.
export type WireStagesAreWhys = Assert<
  Same<
    { [W in WhyWire as W['_tag']]: StageOf<W> },
    { [W in Why as Exclude<W['_tag'], Unrecordable>]: StageOf<W> }
  >
>

/** Wire Schema for a step-1 rejected entry's reason (never carries a place). */
export const RejectedWhyWire = Schema.Union([
  Schema.TaggedStruct('Input', {}),
  Schema.TaggedStruct('Supplied', {}),
  Schema.TaggedStruct('UnknownMessage', {}),
  Schema.TaggedStruct('Unreadable', { stage: StepOneStageSchema }),
  Schema.TaggedStruct('Unavailable', { stage: StepOneStageSchema }),
]).pipe(Schema.toTaggedUnion('_tag'))

// A rejected entry's reasons are wire refusals, with the stage of the first two.
export type RejectedIsOnTheWire = Assert<
  ([RejectedWhy['_tag']] extends [WhyWire['_tag']] ? true : false) &
    ([StageOf<RejectedWhy>] extends [StepOneStage] ? true : false)
>

/** Pattern matching a refusal in an authored `Expect.refused` expectation: a wire variant with each field optional. */
export type WhyPattern = WhyWire extends infer W
  ? W extends { readonly _tag: string }
    ? { readonly _tag: W['_tag'] } & {
        readonly [K in Exclude<keyof W, '_tag'>]?: W[K] | undefined
      }
    : never
  : never

/** Stop a `SegmentWire` place at its first redacted ancestor under `stateAst`. */
export const stopWirePlaceAtRedacted = (
  stateAst: SchemaAST.AST | undefined,
  place: ReadonlyArray<SegmentWire>,
): ReadonlyArray<SegmentWire> => {
  if (stateAst === undefined || place.length === 0) return place
  let current: ReadonlyArray<SchemaAST.AST> = [stateAst]
  if (current.some(isRedactedBranch)) return []
  for (let i = 0; i < place.length; i++) {
    const seg = place[i]!
    const next = Match.valueTags(seg, {
      Field: ({ name }) => stepAstField(current, name),
      SymbolField: ({ key }) => stepAstField(current, Symbol.for(key)),
      Index: ({ index }) => stepAstElement(current, index),
      Key: () => stepAstElement(current),
    })
    if (next.some(isRedactedBranch) || next.length === 0) return place.slice(0, i + 1)
    current = next
  }
  return place
}

/** Convert a runtime `Segment` list to `SegmentWire`, stopping at the first redacted ancestor. */
export const segmentsToWire = (
  segments: ReadonlyArray<Segment>,
  stateAst?: SchemaAST.AST,
): Result.Result<ReadonlyArray<SegmentWire>, UnrecordableError> => {
  let current: ReadonlyArray<SchemaAST.AST> = stateAst === undefined ? [] : [stateAst]
  if (current.some(isRedactedBranch)) return Result.succeed([])
  const out: Array<SegmentWire> = []
  const stoppedNames: Array<string> = []
  for (const seg of segments) {
    if (holdsObject(seg)) break
    const converted = Segment.$match(seg, {
      Field: ({ name }): Result.Result<SegmentWire, UnrecordableError> => {
        if (typeof name === 'symbol') {
          const key = Symbol.keyFor(name)
          if (key === undefined) {
            return Result.fail(
              new UnrecordableError({ reason: 'unregistered-symbol', at: stoppedNames }),
            )
          }
          return Result.succeed({ _tag: 'SymbolField', key })
        }
        return Result.succeed({ _tag: 'Field', name })
      },
      Index: ({ index }) => Result.succeed<SegmentWire>({ _tag: 'Index', index }),
      Key: ({ key }) => Result.succeed<SegmentWire>({ _tag: 'Key', key }),
    })
    if (Result.isFailure(converted)) return Result.fail(converted.failure)
    out.push(converted.success)
    if (converted.success._tag === 'Field') stoppedNames.push(converted.success.name)
    if (current.length > 0) {
      const next = Match.valueTags(converted.success, {
        Field: ({ name }) => stepAstField(current, name),
        SymbolField: ({ key }) => stepAstField(current, Symbol.for(key)),
        Index: ({ index }) => stepAstElement(current, index),
        Key: () => stepAstElement(current),
      })
      if (next.some(isRedactedBranch) || next.length === 0) return Result.succeed(out)
      current = next
    }
  }
  return Result.succeed(out)
}

/** Convert a runtime `Origin` to `OriginWire`, stopping places at redacted ancestors. */
export const originToWire = (
  origin: Origin,
  stateAst?: SchemaAST.AST,
): Result.Result<OriginWire, UnrecordableError> =>
  Origin.$match(origin, {
    Write: ({ target }) =>
      Result.succeed<OriginWire>({
        _tag: 'Write',
        target: stopStringPathAtRedacted(stateAst, target),
      }),
    Selection: ({ place }) =>
      Result.map(segmentsToWire(place, stateAst), wirePlace => ({
        _tag: 'Selection' as const,
        place: wirePlace,
      })),
  })

/** Whether a runtime `Why` is a step-1 refusal (recorded as `Rejected`, never carrying a place). */
export const isStepOneRefusal = (why: Why): boolean =>
  Why.$match(why, {
    Input: () => true,
    Supplied: () => true,
    UnknownMessage: () => true,
    Unreadable: ({ stage }) => isStepOneStage(stage),
    Unavailable: ({ stage }) => isStepOneStage(stage),
    // It names a place of the state, as `Invalid` does.
    State: () => false,
    Guard: () => false,
    GuardRefused: () => false,
    Evaluation: () => false,
    Unwritable: () => false,
    Invalid: () => false,
    Unobservable: () => false,
  })

/** Whether a wire `WhyWire` is a step-1 refusal (forbidden on recorded/generated/witness `Sent` entries). */
export const isStepOneWhyWire = (why: WhyWire): boolean =>
  Match.valueTags(why, {
    Input: () => true,
    Supplied: () => true,
    UnknownMessage: () => true,
    Unreadable: ({ stage }) => isStepOneStage(stage),
    Unavailable: ({ stage }) => isStepOneStage(stage),
    State: () => false,
    Guard: () => false,
    GuardRefused: () => false,
    Evaluation: () => false,
    Unwritable: () => false,
    Invalid: () => false,
  })

/** Extract the place-free `RejectedWhy` for a step-1 refusal, or `Option.none()` for later stages. */
export const toRejectedWhy = (why: Why): Option.Option<RejectedWhy> =>
  Why.$match(why, {
    Input: () => Option.some<RejectedWhy>({ _tag: 'Input' }),
    Supplied: () => Option.some<RejectedWhy>({ _tag: 'Supplied' }),
    UnknownMessage: () => Option.some<RejectedWhy>({ _tag: 'UnknownMessage' }),
    Unreadable: ({ stage }) =>
      isStepOneStage(stage)
        ? Option.some<RejectedWhy>({ _tag: 'Unreadable', stage })
        : Option.none(),
    Unavailable: ({ stage }) =>
      isStepOneStage(stage)
        ? Option.some<RejectedWhy>({ _tag: 'Unavailable', stage })
        : Option.none(),
    State: () => Option.none(),
    Guard: () => Option.none(),
    GuardRefused: () => Option.none(),
    Evaluation: () => Option.none(),
    Unwritable: () => Option.none(),
    Invalid: () => Option.none(),
    Unobservable: () => Option.none(),
  })

/** Convert a runtime `Why` to `WhyWire`, stripping all prose and stopping places at redacted ancestors. */
export const whyToWire = (
  why: Why,
  stateAst?: SchemaAST.AST,
): Result.Result<WhyWire, UnrecordableError> =>
  Why.$match(why, {
    Input: () => Result.succeed<WhyWire>({ _tag: 'Input' }),
    Supplied: () => Result.succeed<WhyWire>({ _tag: 'Supplied' }),
    State: ({ at }) =>
      Result.map(segmentsToWire(at, stateAst), wireAt => ({ _tag: 'State' as const, at: wireAt })),
    UnknownMessage: () => Result.succeed<WhyWire>({ _tag: 'UnknownMessage' }),
    Guard: ({ answer }) => Result.succeed<WhyWire>({ _tag: 'Guard', answer }),
    GuardRefused: ({ refusal }) =>
      Result.succeed<WhyWire>({ _tag: 'GuardRefused', reason: refusal.reason, at: refusal.at }),
    Evaluation: ({ refusal }) =>
      Result.succeed<WhyWire>({ _tag: 'Evaluation', reason: refusal.reason, at: refusal.at }),
    Unwritable: ({ target }) =>
      Result.succeed<WhyWire>({
        _tag: 'Unwritable',
        target: stopStringPathAtRedacted(stateAst, target),
      }),
    Invalid: ({ origin, at }) =>
      Result.flatMap(originToWire(origin, stateAst), wireOrigin =>
        Result.map(segmentsToWire(at, stateAst), wireAt => ({
          _tag: 'Invalid' as const,
          origin: wireOrigin,
          at: wireAt,
        })),
      ),
    Unreadable: ({ stage, at }) => {
      const ast = isStepOneStage(stage) ? undefined : stateAst
      return Result.map(segmentsToWire(at, ast), wireAt => ({
        _tag: 'Unreadable' as const,
        stage,
        at: isStepOneStage(stage) ? [] : wireAt,
      }))
    },
    Unavailable: ({ stage, at }) => {
      const ast = isStepOneStage(stage) ? undefined : stateAst
      return Result.map(segmentsToWire(at, ast), wireAt => ({
        _tag: 'Unavailable' as const,
        stage,
        at: isStepOneStage(stage) ? [] : wireAt,
      }))
    },
    Unobservable: ({ at }) => {
      const stopped = stopStringPathAtRedacted(
        stateAst,
        at.flatMap(s =>
          Segment.$match(s, {
            Field: ({ name }) => (typeof name === 'string' ? [name] : []),
            Index: ({ index }) => [String(index)],
            Key: () => [],
          }),
        ),
      )
      return Result.fail(new UnrecordableError({ reason: 'unobservable', at: stopped }))
    },
  })

/** Re-stop all places in a `WhyWire` (e.g. received from a host or external runner). */
export const stopWhyWire = (why: WhyWire, stateAst?: SchemaAST.AST): WhyWire =>
  Match.valueTags(why, {
    Input: (): WhyWire => why,
    Supplied: (): WhyWire => why,
    State: ({ at }): WhyWire => ({ _tag: 'State', at: stopWirePlaceAtRedacted(stateAst, at) }),
    UnknownMessage: (): WhyWire => why,
    Guard: (): WhyWire => why,
    GuardRefused: (): WhyWire => why,
    Evaluation: (): WhyWire => why,
    Unwritable: ({ target }): WhyWire => ({
      _tag: 'Unwritable',
      target: stopStringPathAtRedacted(stateAst, target),
    }),
    Invalid: ({ at, origin }): WhyWire => ({
      _tag: 'Invalid',
      origin: Match.valueTags(origin, {
        Write: ({ target }): OriginWire => ({
          _tag: 'Write',
          target: stopStringPathAtRedacted(stateAst, target),
        }),
        Selection: ({ place }): OriginWire => ({
          _tag: 'Selection',
          place: stopWirePlaceAtRedacted(stateAst, place),
        }),
      }),
      at: stopWirePlaceAtRedacted(stateAst, at),
    }),
    Unreadable: ({ stage, at }): WhyWire => ({
      _tag: 'Unreadable',
      stage,
      at: isStepOneStage(stage) ? [] : stopWirePlaceAtRedacted(stateAst, at),
    }),
    Unavailable: ({ stage, at }): WhyWire => ({
      _tag: 'Unavailable',
      stage,
      at: isStepOneStage(stage) ? [] : stopWirePlaceAtRedacted(stateAst, at),
    }),
  })

const canonicalText = (value: unknown): string => {
  const res = canonical(value as Hashable)
  return Result.isSuccess(res) ? res.success : JSON.stringify(value)
}

/** Key-order-independent structural equality on `SegmentWire` arrays. */
export const sameSegments = (
  a: ReadonlyArray<SegmentWire>,
  b: ReadonlyArray<SegmentWire>,
): boolean => a.length === b.length && canonicalText(a) === canonicalText(b)

const sameOrigin = (a: OriginWire, b: OriginWire): boolean =>
  a._tag === b._tag && canonicalText(a) === canonicalText(b)

/** Exact structural equality on `WhyWire` compared fields. */
export const equalWhyWire = (a: WhyWire, b: WhyWire): boolean =>
  Match.valueTags(a, {
    Invalid: inv =>
      b._tag === 'Invalid' && sameOrigin(inv.origin, b.origin) && sameSegments(inv.at, b.at),
    Input: () => b._tag === 'Input',
    Supplied: () => b._tag === 'Supplied',
    State: state => b._tag === 'State' && sameSegments(state.at, b.at),
    UnknownMessage: () => b._tag === 'UnknownMessage',
    Guard: g => b._tag === 'Guard' && Object.is(g.answer, b.answer),
    GuardRefused: g => b._tag === 'GuardRefused' && g.reason === b.reason && g.at === b.at,
    Evaluation: e => b._tag === 'Evaluation' && e.reason === b.reason && e.at === b.at,
    Unwritable: u => b._tag === 'Unwritable' && canonicalText(u.target) === canonicalText(b.target),
    Unreadable: u => b._tag === 'Unreadable' && u.stage === b.stage && sameSegments(u.at, b.at),
    Unavailable: u => b._tag === 'Unavailable' && u.stage === b.stage && sameSegments(u.at, b.at),
  })

/** Whether an actual `WhyWire` satisfies an authored `WhyPattern`. */
export const matchesWhyPattern = (pattern: WhyPattern, actual: WhyWire): boolean => {
  if (pattern._tag !== actual._tag) return false
  return Match.valueTags(pattern, {
    Input: () => true,
    Supplied: () => true,
    State: p => actual._tag === 'State' && (p.at === undefined || sameSegments(p.at, actual.at)),
    UnknownMessage: () => true,
    Guard: p =>
      actual._tag === 'Guard' && (p.answer === undefined || Object.is(p.answer, actual.answer)),
    GuardRefused: p =>
      actual._tag === 'GuardRefused' &&
      (p.reason === undefined || p.reason === actual.reason) &&
      (p.at === undefined || p.at === actual.at),
    Evaluation: p =>
      actual._tag === 'Evaluation' &&
      (p.reason === undefined || p.reason === actual.reason) &&
      (p.at === undefined || p.at === actual.at),
    Unwritable: p =>
      actual._tag === 'Unwritable' &&
      (p.target === undefined || canonicalText(p.target) === canonicalText(actual.target)),
    Invalid: p =>
      actual._tag === 'Invalid' &&
      (p.at === undefined || sameSegments(p.at, actual.at)) &&
      (p.origin === undefined || sameOrigin(p.origin, actual.origin)),
    Unreadable: p =>
      actual._tag === 'Unreadable' &&
      (p.stage === undefined || p.stage === actual.stage) &&
      (p.at === undefined || sameSegments(p.at, actual.at)),
    Unavailable: p =>
      actual._tag === 'Unavailable' &&
      (p.stage === undefined || p.stage === actual.stage) &&
      (p.at === undefined || sameSegments(p.at, actual.at)),
  })
}

/** Whether every place named by a refusal pattern stops at or before redacted boundaries. */
export const isPatternStopped = (pattern: WhyPattern, stateAst: SchemaAST.AST): boolean =>
  Match.valueTags(pattern, {
    Input: () => true,
    Supplied: () => true,
    UnknownMessage: () => true,
    Guard: () => true,
    GuardRefused: () => true,
    Evaluation: () => true,
    State: p => p.at === undefined || sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at)),
    Unwritable: p =>
      p.target === undefined ||
      p.target.length === stopStringPathAtRedacted(stateAst, p.target).length,
    Invalid: p =>
      (p.at === undefined || sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))) &&
      (p.origin === undefined ||
        Match.valueTags(p.origin, {
          Write: ({ target }) =>
            target.length === stopStringPathAtRedacted(stateAst, target).length,
          Selection: ({ place }) => sameSegments(place, stopWirePlaceAtRedacted(stateAst, place)),
        })),
    Unreadable: p => {
      if (p.at === undefined) return true
      if (p.stage === 'Input' || p.stage === 'Supplied') return p.at.length === 0
      return sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))
    },
    Unavailable: p => {
      if (p.at === undefined) return true
      if (p.stage === 'Input' || p.stage === 'Supplied') return p.at.length === 0
      return sameSegments(p.at, stopWirePlaceAtRedacted(stateAst, p.at))
    },
  })
