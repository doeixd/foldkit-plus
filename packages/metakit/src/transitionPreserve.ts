/**
 * Shared recorded-admission composition helpers used by `Transition.assemble`,
 * `Transition.lift`, `Machine.states` (`withGuard`), and `Machine.each`.
 * Recorded obligations live explicitly in `keeps.recorded`, so transforms
 * compose only recorded-only admission beside live Schemas without slicing
 * owner arrays or re-running previously bound live checks.
 */
import { Option, Result } from 'effect'
import type { Expr as ExprType } from './path.js'
import {
  recorded,
  type RecordedAdmission,
  type RecordedValueAdmission,
} from './transitionRecorded.js'
import type { Transition, TransitionEnv, WrittenStage } from './transitionShape.js'
import { admits } from './valueCheck.js'
import { type WholeCheck, WholeFailure } from './wholeCheck.js'

/** A copy of `transition` with a new guard `when`, preserving its admission, writes, emits and postcondition. */
export const withGuard = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  recorded<State, Input, Emit, Supplied, InputServices>({
    stateSchema: transition.stateSchema,
    inputSchema: transition.inputSchema,
    suppliedSchema: transition.suppliedSchema,
    carried: transition.carried,
    accepts: transition.accepts,
    keeps: transition.keeps,
    when,
    writes: transition.writes,
    emits: transition.emits,
    ensures: transition.ensures,
  })

/** Whether `transition` carries recorded state owners not backed by live Schemas. */
export const hasRecordedOwners = (
  transition: Pick<Transition<unknown, unknown, unknown, unknown, unknown>, 'keeps'>,
): boolean => Option.isSome(transition.keeps.recorded.state)

/** Compose two written stages in order: `first` runs, then `second` checks the copy `first` made. */
export const composeWritten = (first: WrittenStage, second: WrittenStage): WrittenStage => ({
  copy: given => Result.flatMap(first.copy(given), copied => second.copy(copied)),
  check: (before, candidate, writes, given) =>
    Result.flatMap(first.check(before, candidate, writes, given), checked =>
      second.check(before, checked, writes, given),
    ),
  under: path => composeWritten(first.under(path), second.under(path)),
})

/** Compose a live Schema whole check with a recorded input/supplied admission over the live copy. */
export const composeValueCheck = (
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
    return admits(recordedAdmission.accepts, checked.success)
      ? checked
      : Result.fail(WholeFailure.Invalid({ at: [] }))
  }
}

/** Relocate recorded state admission under `at`, keeping recorded input and supplied admission unchanged. */
export const shiftRecorded = (
  recordedAdmission: RecordedAdmission,
  at: ReadonlyArray<string>,
): RecordedAdmission => {
  if (at.length === 0 || Option.isNone(recordedAdmission.state)) return recordedAdmission
  const state = recordedAdmission.state.value
  return Object.freeze({
    input: recordedAdmission.input,
    supplied: recordedAdmission.supplied,
    state: Option.some(
      Object.freeze({
        written: state.written.under(at),
        owners: Object.freeze(
          state.owners.map(({ at: ownerAt, check }) =>
            Object.freeze({ at: Object.freeze([...at, ...ownerAt]), check }),
          ),
        ),
      }),
    ),
  })
}
