/**
 * A `Transition` from Schemas and the admission it already carried: what a
 * transform rebuilds (`transitionPreserve.ts`), and the published
 * `Transition.assemble`. Every obligation `liveParts` reads from the Schemas
 * is composed with the recorded one of the same place, never replaced by it
 * or by nothing, and a recorded one is taken only where MetaKit sealed it
 * (`authenticRecorded`, `dutiesOf`).
 */
import { Option, Result, type Schema } from 'effect'
import { format } from './path.js'
import { readBy } from './readBy.js'
import { admitting, type StepAdmission } from './stateCopy.js'
import { liveParts } from './transitionAssemble.js'
import {
  sameChecks,
  sameOwnerChecks,
  sameRequirement,
  sameTagWrite,
  sameVariantResult,
  storesNullAs,
} from './sameDuties.js'
import {
  authenticRecorded,
  dutiesOf,
  produced,
  type RecordedAdmission,
  type RecordedValueAdmission,
  sealRecorded,
  type TransitionParts,
  type WriteDuties,
} from './transitionRecorded.js'
import type {
  Accepts,
  Checks,
  Keeps,
  NoSupplied,
  TagWrite,
  Transition,
  TransitionWrite,
  VariantWrite,
  WrittenStage,
} from './transitionShape.js'
import type { WholeCheck } from './wholeCheck.js'
import { HoldPlan, makeWriteHolds } from './writeHolds.js'

/** Compose two written stages in order: `first` runs, then `second` checks the copy `first` made. */
const composeWritten = (first: WrittenStage, second: WrittenStage): WrittenStage => ({
  copy: (given, frame?: StepAdmission) =>
    Result.flatMap(admitting(first.copy, given, frame), copied =>
      admitting(second.copy, copied, frame),
    ),
  check: (before, candidate, writes, given) =>
    Result.flatMap(first.check(before, candidate, writes, given), checked =>
      second.check(before, checked, writes, given),
    ),
  under: path => composeWritten(first.under(path), second.under(path)),
})

const otherTag = (target: ReadonlyArray<string>, live: TagWrite, loaded: TagWrite): string =>
  `[metakit] Transition.assemble: the write of "${format(target)}" is of the tag "${live.tag}" of "${format(live.at)}" by the state Schema given here, and of the tag "${loaded.tag}" of "${format(loaded.at)}" by the loaded definition: a write keeps one tag, so assemble it beside the Schema it was written from`

/** What the write of `target` must find by both `live` and `loaded`, each requirement once. */
const bothVariants = (
  target: ReadonlyArray<string>,
  live: Result.Result<VariantWrite, string>,
  loaded: Result.Result<VariantWrite, string>,
): Result.Result<VariantWrite, string> =>
  Result.flatMap(live, first =>
    Result.map(loaded, second => {
      if (
        Option.isSome(first.tagWrite) &&
        Option.isSome(second.tagWrite) &&
        !sameTagWrite(first.tagWrite.value, second.tagWrite.value)
      )
        throw new Error(otherTag(target, first.tagWrite.value, second.tagWrite.value))
      return {
        checks: [
          ...first.checks,
          ...second.checks.filter(
            check => !first.checks.some(known => sameRequirement(known, check)),
          ),
        ],
        tagWrite: Option.orElse(first.tagWrite, () => second.tagWrite),
      }
    }),
  )

type Held = Pick<TransitionWrite<never, never>, 'holds' | 'optionHold'>
type Duties = Held & Pick<TransitionWrite<never, never>, 'variant'>

/**
 * How a value is held by both `live` and `loaded`: the recorded hold says
 * what a `null` stores, as an arm's own Schema does under a machine's, and
 * the live one holds any other value.
 */
const bothHolds = (live: Held, loaded: Held): Held => {
  const recorded = loaded.holds ?? loaded.optionHold
  const given = live.holds ?? live.optionHold
  if (recorded === undefined) return live
  if (given === undefined || !HoldPlan.$is('Absence')(recorded.held)) return loaded
  const inner = HoldPlan.$is('Absence')(given.held) ? given.held.inner : Option.some(given.held)
  if (Option.isNone(inner)) return loaded
  const both = makeWriteHolds(
    HoldPlan.Absence({ ...recorded.held, inner }),
    Option.flatMap(Option.fromUndefinedOr(given), ({ place }) => place),
  )
  return live.holds === undefined ? { optionHold: both } : { holds: both }
}

const OWED = ['input', 'supplied', 'state'] as const

const newWrite = (target: ReadonlyArray<string>): string =>
  `[metakit] Transition.assemble: the write of "${format(target)}" is not one of the loaded definition's. A definition read with Interpreter.load records what each of its writes must find in the state and what it stores for a null, and no Schema given here says it: keep its writes as they are, or make the transition from its Schemas with Transition.make`

const recordedChecks = (recorded: Option.Option<RecordedValueAdmission>): Checks =>
  Option.match(recorded, { onNone: () => [], onSome: entry => entry.accepts })

/**
 * The whole check that copies a value: its live Schema's, or the recorded one where there is no
 * Schema. The copy then passes every check of both (`accepts`), so the recorded one is not run twice.
 */
const copiedBy = (
  live: Option.Option<WholeCheck>,
  recorded: Option.Option<RecordedValueAdmission>,
): Option.Option<WholeCheck> =>
  Option.orElse(live, () => Option.flatMap(recorded, entry => entry.keeps))

/** Whether the recorded hold of a write to `target` says nothing `state` does not. */
const sameHold = (
  state: Option.Option<Schema.Top>,
  target: ReadonlyArray<string>,
  loaded: Held,
): boolean => {
  const recorded = loaded.holds ?? loaded.optionHold
  return (
    recorded !== undefined && Option.exists(state, ({ ast }) => storesNullAs(ast, target, recorded))
  )
}

/**
 * What `recorded` owes that `live`, worked out from the Schemas alone, does
 * not say itself. A part is left out only where the live Schema gives the very
 * same checks, in the same order, and each write the same duties: never where
 * one would imply the other. A live check with no plain form is a `Tested`,
 * which no recorded one equals. So a definition assembled beside its own
 * Schemas is the transition of those Schemas, and a reader that finds a
 * recorded part has found one the Schemas do not say.
 */
const beyondLive = (
  recorded: RecordedAdmission,
  live: {
    readonly accepts: Accepts
    readonly keeps: Keeps
    readonly stateSchema: Option.Option<Schema.Top>
  },
  writes: ReadonlyArray<
    readonly [live: Pick<TransitionWrite<never, never>, 'target' | 'variant'>, recorded: Duties]
  >,
): RecordedAdmission => {
  const value = (part: 'input' | 'supplied') =>
    Option.filter(
      recorded[part],
      entry => Option.isNone(live.keeps[part]) || !sameChecks(live.accepts[part], entry.accepts),
    )
  const left: RecordedAdmission = {
    input: value('input'),
    supplied: value('supplied'),
    state: Option.filter(
      recorded.state,
      ({ owners }) =>
        Option.isNone(live.keeps.written) ||
        !sameOwnerChecks(live.keeps.owners, owners) ||
        !writes.every(
          ([own, duties]) =>
            sameVariantResult(own.variant, duties.variant) &&
            sameHold(live.stateSchema, own.target, duties),
        ),
    ),
  }
  // One that owes all it did is the one its writes were sealed under.
  return OWED.every(
    part => Option.isSome<unknown>(left[part]) === Option.isSome<unknown>(recorded[part]),
  )
    ? recorded
    : sealRecorded(left)
}

/**
 * A `Transition` of `parts`, snapshotted once into owned frozen data, with
 * what its live Schemas give (`liveParts`) and the recorded admission of
 * `parts.keeps` composed beside it, so reassembly cannot silently drop a
 * loaded obligation. The step reads these records and no Schema.
 */
export const assemble = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: TransitionParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  // Each part, and each part of a write, is read by its name, once: also where it is inherited.
  const { keeps, writes, stateSchema, inputSchema, suppliedSchema } = parts
  const { carried: owners, when, emits, ensures } = parts
  // A write's target and value go to `liveParts`, what it carried is asked for here.
  const taken = Array.from(
    writes,
    ({
      _tag,
      target,
      value,
      variant,
      holds,
      optionHold,
    }: (typeof writes)[number] & Partial<WriteDuties>) => ({
      _tag,
      target,
      value,
      ...(variant === undefined ? {} : { variant }),
      holds,
      optionHold,
    }),
  )
  const carried = authenticRecorded(keeps)
  const live = liveParts<State, Input, Supplied, InputServices>(
    {
      stateSchema,
      inputSchema,
      suppliedSchema,
      carried: owners,
      when,
      emits,
      ensures,
      writes: taken,
    },
    Option.isSome(carried.state),
  )
  // What a recorded write must find and store is on it alone, so none is taken for a new one.
  const duties = Option.isNone(carried.state)
    ? []
    : live.writes.map((write, at) =>
        Option.getOrThrowWith(
          dutiesOf({ ...taken[at]!, target: write.target }, carried),
          () => new Error(newWrite(write.target)),
        ),
      )
  const recorded = beyondLive(
    carried,
    live,
    duties.map((each, at) => [live.writes[at]!, each] as const),
  )
  // A loaded definition that owes nothing beyond the Schemas is the transition of them, and reads by them.
  const bound =
    OWED.some(part => Option.isSome<unknown>(carried[part])) &&
    OWED.every(part => Option.isNone<unknown>(recorded[part]))
      ? readBy(live, {
          state: live.stateSchema,
          input: live.inputSchema,
          supplied: live.suppliedSchema,
        })
      : live
  return produced<State, Input, Emit, Supplied, InputServices>({
    ...bound,
    accepts: {
      input: [...live.accepts.input, ...recordedChecks(recorded.input)],
      supplied: [...live.accepts.supplied, ...recordedChecks(recorded.supplied)],
    },
    keeps: {
      input: copiedBy(live.keeps.input, recorded.input),
      supplied: copiedBy(live.keeps.supplied, recorded.supplied),
      ...Option.match(recorded.state, {
        onNone: () => ({ written: live.keeps.written, owners: live.keeps.owners }),
        onSome: ({ written, owners }) => ({
          written: Option.some(
            Option.match(live.keeps.written, {
              onNone: () => written,
              onSome: first => composeWritten(first, written),
            }),
          ),
          owners: [...live.keeps.owners, ...owners],
        }),
      }),
      recorded,
    },
    writes: Option.isNone(recorded.state)
      ? bound.writes
      : live.writes.map((write, at) => {
          const { _tag, target, value } = write
          const { holds, optionHold } = bothHolds(write, duties[at]!)
          return {
            _tag,
            target,
            value,
            variant: bothVariants(target, write.variant, duties[at]!.variant),
            holds,
            optionHold,
          }
        }),
  })
}
