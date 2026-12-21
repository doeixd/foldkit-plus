/**
 * Shared transition reconstruction helpers that keep recorded admission intact
 * when an existing `Transition` is guarded (`withGuard`), bound
 * (`withStateSchema`), lifted (`Transition.lift`), or placed over keyed rows
 * (`Machine.each`).
 */
import { Option, Result } from 'effect'
import type { Expr as ExprType } from './path.js'
import { recorded } from './transitionRecorded.js'
import type { NoSupplied, Transition, TransitionEnv, WrittenStage } from './transitionShape.js'
import type { Check } from './valueCheck.js'
import type { WholeCheck } from './wholeCheck.js'

/** A copy of `transition` with a new guard `when`, preserving its admission, writes, emits and postcondition. */
export const withGuard = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  recorded<State, Input, Emit, Supplied, InputServices>({
    ...transition,
    when,
  })

/** Number of live Schema state owners (`stateSchema` + `carried`) carried by `transition`. */
const liveOwnerCount = (
  transition: Pick<
    Transition<unknown, unknown, unknown, unknown, unknown>,
    'stateSchema' | 'carried'
  >,
): number => (Option.isSome(transition.stateSchema) ? 1 : 0) + transition.carried.length

/** Whether `transition` carries recorded state owners not backed by live Schemas. */
export const hasRecordedOwners = (
  transition: Pick<
    Transition<unknown, unknown, unknown, unknown, unknown>,
    'stateSchema' | 'carried' | 'keeps'
  >,
): boolean => transition.keeps.owners.length > liveOwnerCount(transition)

/** Compose two written stages in order: `first` runs, then `second` checks the copy `first` made. */
const composeWritten = (first: WrittenStage, second: WrittenStage): WrittenStage => ({
  copy: given => Result.flatMap(first.copy(given), copied => second.copy(copied)),
  check: (before, candidate, writes, given) =>
    Result.flatMap(first.check(before, candidate, writes, given), checked =>
      second.check(before, checked, writes, given),
    ),
  under: path => composeWritten(first.under(path), second.under(path)),
})

/**
 * Restore recorded admission obligations on `assembled` where live Schemas
 * are absent: recorded input and supplied checks from `source` (or an explicit
 * `input` override, as `Machine.each` builds for keyed inputs), and
 * recorded-only state owners relocated under `at` (skipped when `keepState` is
 * false, as `Machine.each` checks row ownership per row).
 */
export const preserveAdmission = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  source: Pick<
    Transition<unknown, unknown, unknown, unknown, unknown>,
    'stateSchema' | 'inputSchema' | 'suppliedSchema' | 'carried' | 'accepts' | 'keeps'
  >,
  assembled: Transition<State, Input, Emit, Supplied, InputServices>,
  options?: {
    readonly at?: ReadonlyArray<string>
    readonly keepState?: boolean
    readonly input?: {
      readonly accepts: Check
      readonly keeps: Option.Option<WholeCheck>
    }
  },
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const inputOverride = options?.input
  const keepInput =
    inputOverride !== undefined ||
    (Option.isNone(assembled.inputSchema) && Option.isNone(source.inputSchema))
  const keepSupplied =
    Option.isNone(assembled.suppliedSchema) && Option.isNone(source.suppliedSchema)
  const at = options?.at ?? []
  const extraOwners =
    options?.keepState === false ? [] : source.keeps.owners.slice(liveOwnerCount(source))
  const sourceWritten =
    extraOwners.length > 0 ? Option.getOrUndefined(source.keeps.written) : undefined
  const keepState = sourceWritten !== undefined
  if (!keepInput && !keepSupplied && !keepState) return assembled
  const shiftedOwners =
    at.length === 0
      ? extraOwners
      : extraOwners.map(({ at: ownerAt, check }) => ({
          at: [...at, ...ownerAt],
          check,
        }))
  const shiftedWritten =
    sourceWritten === undefined
      ? undefined
      : at.length === 0
        ? sourceWritten
        : sourceWritten.under(at)
  const written =
    shiftedWritten === undefined
      ? assembled.keeps.written
      : Option.match(assembled.keeps.written, {
          onNone: () => Option.some(shiftedWritten),
          onSome: base => Option.some(composeWritten(base, shiftedWritten)),
        })
  return recorded<State, Input, Emit, Supplied, InputServices>({
    ...assembled,
    accepts: {
      input:
        inputOverride !== undefined
          ? inputOverride.accepts
          : keepInput
            ? source.accepts.input
            : assembled.accepts.input,
      supplied: keepSupplied ? source.accepts.supplied : assembled.accepts.supplied,
    },
    keeps: {
      input:
        inputOverride !== undefined
          ? inputOverride.keeps
          : keepInput
            ? source.keeps.input
            : assembled.keeps.input,
      supplied: keepSupplied ? source.keeps.supplied : assembled.keeps.supplied,
      written,
      owners: keepState ? [...assembled.keeps.owners, ...shiftedOwners] : assembled.keeps.owners,
    },
  })
}
