/**
 * A `Transition` from Schemas and the admission it already carried: what a
 * transform rebuilds (`transitionPreserve.ts`), and the published
 * `Transition.assemble`. Every obligation `liveParts` reads from the Schemas
 * is composed with the recorded one of the same place, never replaced by it
 * or by nothing, and a recorded one is taken only where MetaKit sealed it
 * (`authenticRecorded`, `dutiesOf`).
 */
import { Option, Result } from 'effect'
import { liveParts } from './transitionAssemble.js'
import {
  authenticRecorded,
  dutiesOf,
  produced,
  type RecordedValueAdmission,
  type TransitionParts,
} from './transitionRecorded.js'
import type {
  Checks,
  NoSupplied,
  Transition,
  VariantCheck,
  VariantWrite,
  WrittenStage,
} from './transitionShape.js'
import { admittedBy } from './acceptedBy.js'
import { type WholeCheck, WholeFailure } from './wholeCheck.js'

/** Compose two written stages in order: `first` runs, then `second` checks the copy `first` made. */
const composeWritten = (first: WrittenStage, second: WrittenStage): WrittenStage => ({
  copy: given => Result.flatMap(first.copy(given), copied => second.copy(copied)),
  check: (before, candidate, writes, given) =>
    Result.flatMap(first.check(before, candidate, writes, given), checked =>
      second.check(before, checked, writes, given),
    ),
  under: path => composeWritten(first.under(path), second.under(path)),
})

/** One requirement's identity: its texts and scalar tags in one order, whichever producer wrote it. */
const requirementKey = ({ at, tag, field, allowed }: VariantCheck): string =>
  JSON.stringify([at, tag, field, allowed])

/** What a write must find by both `live` and `loaded`, each requirement once. */
const bothVariants = (
  live: Result.Result<VariantWrite, string>,
  loaded: Result.Result<VariantWrite, string>,
): Result.Result<VariantWrite, string> =>
  Result.flatMap(live, first =>
    Result.map(loaded, second => {
      const known = new Set(first.checks.map(requirementKey))
      return {
        checks: [
          ...first.checks,
          ...second.checks.filter(check => !known.has(requirementKey(check))),
        ],
        tagWrite: Option.orElse(first.tagWrite, () => second.tagWrite),
      }
    }),
  )

/** Compose a live Schema whole check with a recorded input/supplied admission over the live copy. */
const composeValueCheck = (
  live: WholeCheck,
  recordedAdmission: RecordedValueAdmission,
): WholeCheck => {
  return value => {
    const first = live(value)
    if (Result.isFailure(first)) return first
    const checked = Option.isSome(recordedAdmission.keeps)
      ? recordedAdmission.keeps.value(first.success)
      : first
    if (Result.isFailure(checked)) return checked
    return admittedBy(recordedAdmission.accepts, checked.success)
      ? checked
      : Result.fail(WholeFailure.Invalid({ at: [] }))
  }
}

const recordedChecks = (recorded: Option.Option<RecordedValueAdmission>): Checks =>
  Option.match(recorded, { onNone: () => [], onSome: entry => entry.accepts })

/** The whole check of a value: its live Schema's and the recorded one, whichever it has, both where it has both. */
const keepsBoth = (
  live: Option.Option<WholeCheck>,
  recorded: Option.Option<RecordedValueAdmission>,
): Option.Option<WholeCheck> =>
  Option.match(recorded, {
    onNone: () => live,
    onSome: entry =>
      Option.match(live, {
        onNone: () => entry.keeps,
        onSome: check => Option.some(composeValueCheck(check, entry)),
      }),
  })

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
  const { keeps, ...given } = parts
  // Each write read once: its target and value go to `liveParts`, what it carried is asked for here.
  const taken = Array.from(given.writes, write => ({ ...write }))
  const recorded = authenticRecorded(keeps)
  const live = liveParts<State, Input, Supplied, InputServices>(
    { ...given, writes: taken },
    Option.isSome(recorded.state),
  )
  return produced<State, Input, Emit, Supplied, InputServices>({
    ...live,
    accepts: {
      input: [...live.accepts.input, ...recordedChecks(recorded.input)],
      supplied: [...live.accepts.supplied, ...recordedChecks(recorded.supplied)],
    },
    keeps: {
      input: keepsBoth(live.keeps.input, recorded.input),
      supplied: keepsBoth(live.keeps.supplied, recorded.supplied),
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
    writes: live.writes.map((write, at) =>
      // What a loaded write must find is recorded on it alone, so it is kept beside the live Schema's.
      Option.match(
        Option.filter(dutiesOf(taken[at]!), () => Option.isSome(recorded.state)),
        {
          onNone: () => write,
          onSome: ({ variant, holds, optionHold }) => ({
            ...write,
            variant: bothVariants(write.variant, variant),
            ...(write.holds === undefined && write.optionHold === undefined
              ? { holds, optionHold }
              : {}),
          }),
        },
      ),
    ),
  })
}
