/**
 * What a step loaded with `Interpreter.load` runs of the records its
 * definition carries: how each write stores a `null`, and the checks of its
 * input, its supplied values and its state.
 *
 * Interim, and written to be deleted: the step skeleton run over the plain
 * concrete domain (`docs/design/metakit-step-pipeline-DESIGN.md`, "The
 * loaded bundle") replaces what follows, reading the same carried descriptor
 * and checks. Until then a loaded step runs the reference's stages with the
 * two answers the bundle carries, each through code that is the reference's
 * own or the lowered step's, never a copy: a write's `absence` goes through
 * `heldAbsence`, the hold every writer runs, as the plan's `Absence` step;
 * the kept checks go through the lowered runtime's `State` and `Written`
 * checks (`hostStages`), their refusals named as `Transition.step` names
 * them.
 */
import { Data, Option, Result } from 'effect'
import { copiedUnder } from './acceptedBy.js'
import { absenceKinds, heldAbsence, isAbsentWrite, type AbsenceForms } from './absenceWrite.js'
import type { PortableAbsence } from './bundleSchema.js'
import { effectOptions } from './effectOptions.js'
import type * as Lowered from './loweredBase.js'
import type { Owners } from './loweredPlaces.js'
import { decoded, hostStages } from './loweredWritten.js'
import { unknownTag, type DefinitionPlace } from './malformed.js'
import { admissionOf, admitting, type StepAdmission } from './stateCopy.js'
import { Segment } from './storedPath.js'
import type { Accepts, Checks, Keeps, WrittenStage } from './transitionShape.js'
import { Origin, Refused, Why } from './transitionStep.js'
import type { Check, PortableCheck } from './valueCheck.js'
import type { WholeCheck, WholeFailure } from './wholeCheck.js'
import type { HoldPlan, WriteHolds } from './writeHolds.js'

/** The check of each Schema a loaded step keeps, at its place in the state. */
type KeptChecks = ReadonlyArray<{
  readonly at: ReadonlyArray<string>
  readonly check: PortableCheck
}>

/** Builds the plan the hold runs, so the page holds no `writeHolds` module. */
const Plan = /* @__PURE__ */ Data.taggedEnum<HoldPlan>()

/** The hold of a write whose place stores `absence` for a `null`: the `Absence` step of the reference's plan, on the profile's scalar places. */
export const absenceHold = (
  { write, forms: given }: PortableAbsence,
  at: DefinitionPlace,
): WriteHolds => {
  if (!isAbsentWrite(write)) throw unknownTag(write, 'way to write an absence', [...at, 'write'])
  const listed = [...given]
  const unknown = listed.findIndex(form => !absenceKinds.includes(form))
  if (unknown >= 0) throw unknownTag(listed[unknown], 'form of absence', [...at, 'forms', unknown])
  const forms: AbsenceForms = {
    none: listed.includes('none'),
    null: listed.includes('null'),
    omitted: listed.includes('omitted'),
    undefined: listed.includes('undefined'),
  }
  return {
    held: Plan.Absence({ write, forms, inner: Option.none() }),
    holdsOption: false,
    choosesForm: write !== 'refused',
    // Only a scalar is stored here, and a definition loaded from records names no Schema.
    place: Option.none(),
    hold: (value, before) => (value === null ? heldAbsence(forms, write, before) : value),
  }
}

const segmentOf = (segment: Lowered.Segment): Segment => {
  switch (segment._tag) {
    case 'Field':
      return Segment.Field({ name: segment.name })
    case 'Index':
      return Segment.Index({ index: segment.index })
    case 'Key':
      return Segment.Key({ key: segment.key })
    default:
      return segment satisfies never
  }
}

const placeOf = (at: ReadonlyArray<Lowered.Segment>): ReadonlyArray<Segment> => at.map(segmentOf)

const originOf = (origin: Lowered.Origin): Origin => {
  switch (origin._tag) {
    case 'Write':
      return Origin.Write({ target: origin.target })
    case 'Selection':
      return Origin.Selection({ place: placeOf(origin.place) })
    default:
      return origin satisfies never
  }
}

/** A refusal of the lowered `State` or `Written` check, as `Transition.step` names it. */
const refusedOf = (why: Lowered.Why): Refused => {
  switch (why._tag) {
    case 'State':
      return new Refused({ why: Why.State({ at: placeOf(why.at) }) })
    case 'Invalid':
      return new Refused({
        why: Why.Invalid({ origin: originOf(why.origin), at: placeOf(why.at) }),
      })
    case 'Unreadable':
      return new Refused({
        why: Why.Unreadable({ stage: why.stage, at: placeOf(why.at), kind: why.kind }),
      })
    case 'Unavailable':
      return new Refused({ why: Why.Unavailable({ stage: why.stage, at: placeOf(why.at) }) })
    case 'Input':
    case 'Supplied':
    case 'UnknownMessage':
    case 'Guard':
    case 'GuardRefused':
    case 'Evaluation':
    case 'Unwritable':
      throw new Error(`a loaded step's state check gave ${why._tag}, which no state check gives`)
    default:
      return why satisfies never
  }
}

const Failure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()
const host = /* @__PURE__ */ hostStages(effectOptions)

/** `check` with any `Tested` replaced by `Anything`, so `taken` and `decoded` can walk its structure without Schema. */
const copyGuideOf = (check: Check): PortableCheck => {
  switch (check._tag) {
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
      return check
    case 'Struct':
      return {
        _tag: 'Struct',
        fields: check.fields.map(field => ({
          name: field.name,
          check: copyGuideOf(field.check),
          optional: field.optional,
        })),
      }
    case 'List':
      return {
        _tag: 'List',
        ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
        ...(check.selected === undefined ? {} : { selected: check.selected }),
        elements: check.elements.map(element => ({
          check: copyGuideOf(element.check),
          optional: element.optional,
        })),
        rest: check.rest.map(copyGuideOf),
        rules: check.rules,
      }
    case 'Union':
      return { _tag: 'Union', members: check.members.map(copyGuideOf) }
    case 'Option':
      return { _tag: 'Option', value: copyGuideOf(check.value) }
    case 'Set':
      return { _tag: 'Set', element: copyGuideOf(check.element) }
    case 'Tested':
      return { _tag: 'Anything' }
    default:
      return check satisfies never
  }
}

/**
 * The `Input` or `Supplied` stage of a loaded step: reads `value` once into a
 * copy under `check` (refusing accessors unrun and unreadable values with their
 * stage and place), then verifies decoded form so `admission` checks the copy alone.
 */
const admittedStage = (check: Check, stage: 'Input' | 'Supplied'): WholeCheck => {
  const guide = copyGuideOf(check)
  return (value, frame?: StepAdmission) => {
    const read = host.taken(guide, value, stage, undefined, admissionOf(frame))
    if (!read.ok) {
      switch (read.why._tag) {
        case 'Unreadable':
          return Result.fail(Failure.Unreadable({ at: placeOf(read.why.at), kind: read.why.kind }))
        case 'Input':
        case 'Supplied':
        case 'State':
        case 'Invalid':
        case 'Unavailable':
        case 'UnknownMessage':
        case 'Guard':
        case 'GuardRefused':
        case 'Evaluation':
        case 'Unwritable':
          return Result.fail(Failure.Invalid({ at: [] }))
        default:
          return read.why satisfies never
      }
    }
    return decoded(guide, read.value)
      ? Result.succeed(read.value)
      : Result.fail(Failure.Invalid({ at: [] }))
  }
}

/** The stages of every check a value must pass, each over the copy the one before made. */
const admittedStages = (checks: Checks, stage: 'Input' | 'Supplied'): WholeCheck => {
  const stages = copiedUnder(checks).map(check => admittedStage(check, stage))
  return (value, frame?: StepAdmission) =>
    stages.reduce<ReturnType<WholeCheck>>(
      (read, each) => Result.flatMap(read, copy => admitting(each, copy, frame)),
      Result.succeed(value),
    )
}

/** The `State` and `Written` stages of the Schemas a loaded step keeps (`owners`), as the lowered step runs them. */
const keptStage = (owners: Owners): WrittenStage => ({
  copy: (given, frame?: StepAdmission) => {
    const copied = host.copied(owners, given, undefined, admissionOf(frame))
    return copied.ok ? Result.succeed(copied.state) : Result.fail(refusedOf(copied.why))
  },
  check: (before, candidate, writes, given = before) => {
    const checked = host.written(
      owners,
      before,
      candidate,
      writes.map(write => write.target),
      given,
    )
    return checked.ok ? Result.succeed(checked.state) : Result.fail(refusedOf(checked.why))
  },
  under: path => keptStage(owners.map(([check, at]) => [check, [...path, ...at]] as const)),
})

/** The whole checks a loaded step keeps: read-once input and supplied stages, and its state owners. */
export const keepsOf = (accepts: Accepts, kept: KeptChecks): Keeps => {
  const input = Option.some(admittedStages(accepts.input, 'Input'))
  const supplied = Option.some(admittedStages(accepts.supplied, 'Supplied'))
  const written = keptStage(kept.map(({ at, check }) => [check, at] as const))
  return {
    input,
    supplied,
    written: Option.some(written),
    owners: kept,
    recorded: Object.freeze({
      input: Option.some(Object.freeze({ accepts: accepts.input, keeps: input })),
      supplied: Option.some(Object.freeze({ accepts: accepts.supplied, keeps: supplied })),
      state: Option.some(Object.freeze({ written, owners: kept })),
    }),
  }
}
