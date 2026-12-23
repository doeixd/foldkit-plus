/**
 * Vitest matchers for MetaKit's results. Each one prints a result and asserts
 * the result's own verdict, read once; none judges again. None passes on an
 * `Unknown`, so none can be negated: `.not` would pass on `Unknown` (use the
 * opposite matcher, such as `toBeRefuted` or `toDiffer`). Given an `Effect`,
 * a matcher runs it, and a failure throws (Vitest's `.not` would invert a
 * `{ pass: false }`).
 */
import { Cause, Effect, Exit, Option } from 'effect'
import type {
  MatcherResult as ExpectationResult,
  MatcherState,
  SyncMatcherResult as SyncExpectationResult,
} from 'vitest'
import { pretty as historyPretty } from './historyPretty.js'
import type { AnyMachine } from './historyTypes.js'
import type { Verification } from './historyVerdict.js'
import { passed } from './historyWitness.js'
import type { MachineProofReport, Proof } from './prove.js'
import { pretty as provePretty } from './provePretty.js'
import type { ExploreResult, ReachResult } from './temporalExploreTypes.js'
import { pretty as temporalPretty } from './temporalPretty.js'
import * as Verdict from './verdict.js'

type ProofSubject = Proof | MachineProofReport

/** The value a matcher reads: `T` itself, or what an `Effect` with no requirements produces. */
type Subject<T> =
  T extends Effect.Effect<infer A, unknown, infer R>
    ? [R] extends [never]
      ? A
      : 'an Effect that needs services: provide them first'
    : T

/** What a matcher returns: a promise to await for an `Effect`, else Vitest's `R`. */
type Returns<R, T> = T extends Effect.Effect<unknown, unknown, unknown> ? Promise<void> : R

/**
 * The matcher's arguments when `T` holds `Accepted` (or is not known, as in
 * `expect.extend`'s own types), else a parameter nothing satisfies, so a
 * matcher used on the wrong result is an error on its line.
 */
type ArgsFor<T, Accepted, Args extends ReadonlyArray<unknown>> = unknown extends T
  ? Args
  : [Subject<T>] extends [Accepted]
    ? Args
    : [received: `expected ${string}`, ...never[]]

/** What the history matchers read: a `Verification`'s shape. */
interface VerificationShape {
  readonly identity: { readonly _tag: string }
  readonly run: { readonly _tag: string }
}

/** What `toReach` reads: a `Temporal.reach` answer's shape. */
interface ReachShape {
  readonly _tag: 'Reached' | 'Unreached'
}

/** What `toFindDefect` reads: a `Temporal.explore` answer's shape. */
interface ExploreShape {
  readonly _tag: 'Defect' | 'StartDefect' | 'Unknown'
}

/** The matchers `expect.extend(matchers)` installs, as `expect(…)` types them. */
export interface MetaKitMatchers<R, T> {
  /** A history's verification passed (`History.passed`). Not negatable: use `toDiffer`. */
  toPass(...args: ArgsFor<T, VerificationShape, []>): Returns<R, T>
  /** A history's replay differs from what it expects (`run` is `Differs`). Not negatable. */
  toDiffer(...args: ArgsFor<T, VerificationShape, []>): Returns<R, T>
  /** `Temporal.reach` reached its target. Not negatable: an `Unreached` walk may be cut. */
  toReach(...args: ArgsFor<T, ReachShape, [machine?: AnyMachine]>): Returns<R, T>
  /** `Temporal.explore` found a defect (`Defect` or `StartDefect`). Not negatable. */
  toFindDefect(...args: ArgsFor<T, ExploreShape, [machine?: AnyMachine]>): Returns<R, T>
  /**
   * Proved: a proof is `True` and not vacuous; a report proves every arm (each
   * entry `proved`, none vacuous) and checked its start. Not negatable: use `toBeRefuted`.
   */
  toBeProved(...args: ArgsFor<T, ProofSubject, [machine?: AnyMachine]>): Returns<R, T>
  /** Refuted: a proof is `False`; a report refutes some arm. Not negatable. */
  toBeRefuted(...args: ArgsFor<T, ProofSubject, [machine?: AnyMachine]>): Returns<R, T>
}

declare module 'vitest' {
  interface Matchers<R, T> extends MetaKitMatchers<R, T> {}
}

/** A matcher as `expect.extend` calls it: the result it reads, or an `Effect` producing it. */
export type Matcher<S> = (
  this: MatcherState,
  received: S | Effect.Effect<S, unknown>,
  machine?: AnyMachine,
) => ExpectationResult

/** One matcher: refuse `.not`, run an `Effect` (throwing on its failure), then read. */
const matcher = <S>(
  name: string,
  read: (subject: S, machine: AnyMachine | undefined) => SyncExpectationResult,
): Matcher<S> =>
  function (this: MatcherState, received: S | Effect.Effect<S, unknown>, machine?: AnyMachine) {
    if (this.isNot) {
      throw new Error(
        `[metakit] .not.${name}() is refused: the result can be Unknown, and "not ${name}" would pass on it. Assert the opposite verdict with its own matcher.`,
      )
    }
    if (!Effect.isEffect(received)) return read(received, machine)
    return Effect.runPromiseExit(received).then(exit =>
      Exit.match(exit, {
        onSuccess: value => read(value, machine),
        onFailure: cause => {
          throw new Error(`[metakit] ${name}: the Effect failed\n${Cause.pretty(cause)}`)
        },
      }),
    )
  }

const result = (pass: boolean, text: () => string): SyncExpectationResult => ({
  pass,
  message: text,
})

const isReport = (subject: ProofSubject): subject is MachineProofReport => 'entries' in subject

const vacuous = (verdict: Proof): boolean =>
  Verdict.isTrue(verdict) && Option.exists(verdict.evidence, e => e.vacuous === true)

const proved = (subject: ProofSubject): boolean =>
  isReport(subject)
    ? subject.startChecked &&
      subject.entries.every(entry => entry.status === 'proved' && !vacuous(entry.verdict))
    : Verdict.isTrue(subject) && !vacuous(subject)

const refuted = (subject: ProofSubject): boolean =>
  isReport(subject)
    ? subject.entries.some(entry => entry.status === 'refuted')
    : Verdict.isFalse(subject)

const startNote = (subject: ProofSubject): string =>
  isReport(subject) && !subject.startChecked
    ? '\nSTART not checked: the machine has no start, so the induction has no base case.'
    : ''

/** The matchers `matchers` holds, one per method of `MetaKitMatchers`, each typed by the result it reads. */
// A type alias, not an interface: `expect.extend` takes a record, which an interface is not.
export type MatcherSet = {
  readonly toPass: Matcher<Verification<AnyMachine>>
  readonly toDiffer: Matcher<Verification<AnyMachine>>
  readonly toReach: Matcher<ReachResult<AnyMachine>>
  readonly toFindDefect: Matcher<ExploreResult<AnyMachine>>
  readonly toBeProved: Matcher<ProofSubject>
  readonly toBeRefuted: Matcher<ProofSubject>
}

/** The matchers. Install once in a setup file: `expect.extend(matchers)`. */
export const matchers: MatcherSet = {
  toPass: matcher('toPass', (v: Verification<AnyMachine>) =>
    result(passed(v), () => historyPretty(v)),
  ),
  toDiffer: matcher('toDiffer', (v: Verification<AnyMachine>) =>
    result(v.run._tag === 'Differs', () => `expected the history to differ\n${historyPretty(v)}`),
  ),
  toReach: matcher('toReach', (r: ReachResult<AnyMachine>, machine) =>
    result(r._tag === 'Reached', () => temporalPretty(r, machine)),
  ),
  toFindDefect: matcher('toFindDefect', (r: ExploreResult<AnyMachine>, machine) =>
    result(r._tag === 'Defect' || r._tag === 'StartDefect', () => temporalPretty(r, machine)),
  ),
  toBeProved: matcher('toBeProved', (p: ProofSubject, machine) =>
    result(proved(p), () => `expected it to be proved\n${provePretty(p, machine)}${startNote(p)}`),
  ),
  toBeRefuted: matcher('toBeRefuted', (p: ProofSubject, machine) =>
    result(refuted(p), () => `expected it to be refuted\n${provePretty(p, machine)}`),
  ),
}
