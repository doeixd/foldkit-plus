/**
 * Core types, brands, errors, and runner contracts for MetaKit histories.
 *
 * A `History<M>` is branded with a module-private symbol that only in-process
 * constructors set. Decoding bytes yields `Decoded<M>`, which lacks the brand
 * and is rejected at compile time by `replay`, `cut`, and `adopt`.
 */
import { Context, Data, Effect, Option, Schema } from 'effect'
import type { Digest, HashDomain } from './hash.js'
import type {
  ClientTransitions,
  EmitOf,
  InputOf,
  Machine,
  SuppliedOf,
  WireMessageOf,
} from './machineTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import type { LowerUnsupportedError } from './passes/error.js'
import type { Expr } from './path.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { TransitionPostEnv } from './transitionShape.js'
import type { CheckingStage } from './writeStepOrder.js'
import type { WhyWire, WhyPattern, SegmentWire } from './historyWire.js'
import type { MachineSignature } from './historySignature.js'

/** Wire format identifier for MetaKit histories. */
export const FORMAT = 'metakit-history@1' as const

/** Content-hash domain for histories (`metakit/history@1`). */
export const HISTORY_DOMAIN: HashDomain<'history'> = {
  kind: 'history',
  version: 1,
  tag: 'metakit/history@1',
}

/** Dispatch mode recorded in a history header. */
export type HistoryMode = 'host' | 'client'

/** Any MetaKit machine type. */
export type AnyMachine = Machine<any, Readonly<Record<string, any>>>

/** State type of machine or machine signature `M`. */
export type StateOf<M> = M extends MachineSignature<infer S, any> ? S : never

/** Transitions record of machine or machine signature `M`. */
export type TransitionsOf<M> =
  M extends MachineSignature<any, infer T extends Readonly<Record<string, unknown>>> ? T : never

/** Arm tag union of machine `M`. */
export type TagOf<M> = keyof TransitionsOf<M> & string

/** Client-callable arm tag union of machine `M`. */
export type ClientTagOf<M> = keyof ClientTransitions<TransitionsOf<M>> & string

/** Emitted record union of machine `M`. */
export type EmitOfMachine<M> = EmitOf<TransitionsOf<M>>

/** Wire message union of machine `M`. */
export type MessageOfMachine<M> = WireMessageOf<TransitionsOf<M>>

/** Any arm value belonging to machine `M`. */
export type ArmOf<M> = TransitionsOf<M>[TagOf<M>]

/** Any client-callable arm value belonging to machine `M`. */
export type ClientArmOf<M> = ClientTransitions<TransitionsOf<M>>[ClientTagOf<M>]

/** Definition hashes pinned by a run-produced history. */
export interface Pins {
  readonly stateSchema: Digest<'schema'>
  readonly arms: Readonly<Record<string, Option.Option<Digest<'transition'>>>>
  readonly foreign: Readonly<Record<string, Option.Option<string>>>
}

/** A command sent to a machine in a history entry. */
export type SentCommand<M> = {
  readonly [K in TagOf<M>]: {
    readonly _tag: 'Sent'
    readonly arm: K
    readonly input: InputOf<TransitionsOf<M>[K]>
    readonly supplied: [keyof SuppliedOf<TransitionsOf<M>[K]>] extends [never]
      ? Readonly<Record<string, never>>
      : SuppliedOf<TransitionsOf<M>[K]>
  }
}[TagOf<M>]

/** An undecoded JSON command allowed only in `Authored` histories. */
export interface RawCommand {
  readonly _tag: 'Raw'
  readonly message: unknown
  readonly supplied?: unknown
}

/** A step-1 rejected command allowed only in `Recorded` histories (no input or place). */
export interface RejectedCommand<M> {
  readonly _tag: 'Rejected'
  readonly arm: Option.Option<TagOf<M>>
}

export type RecordedCommand<M> = SentCommand<M> | RejectedCommand<M>
export type AuthoredCommand<M> = SentCommand<M> | RawCommand
export type Command<M> = SentCommand<M> | RawCommand | RejectedCommand<M>

/** Step-1 rejection reason stored on a `Rejected` entry (never holds a place or prose). */
export type RejectedWhy =
  | { readonly _tag: 'Input' }
  | { readonly _tag: 'Supplied' }
  | { readonly _tag: 'UnknownMessage' }
  | { readonly _tag: 'Unreadable'; readonly stage: 'Input' | 'Supplied' }
  | { readonly _tag: 'Unavailable'; readonly stage: 'Input' | 'Supplied' }

/** Exact outcome of a stepped entry. */
export type Outcome<M> =
  | {
      readonly _tag: 'Admitted'
      readonly writes: ReadonlyArray<ObservedWrite>
      readonly emitted: ReadonlyArray<EmitOfMachine<M>>
    }
  | {
      readonly _tag: 'Refused'
      readonly why: WhyWire
    }

/** Outcome of a `Rejected` entry (never holds a place). */
export interface RejectedOutcome {
  readonly _tag: 'Refused'
  readonly why: RejectedWhy
}

/** A post-step predicate expression over `{ state, input, supplied, next }`. */
export type PostPredicate<M> = Expr<TransitionPostEnv<StateOf<M>, any, any>, boolean | null>

/** A state invariant expression over `{ state }` (or `StateOf<M>`). */
export type StatePredicate<M> = Expr<StateOf<M>, boolean | null>

/** What an author expects from an entry. */
export type Expectation<M> =
  | { readonly _tag: 'Exact'; readonly outcome: Outcome<M> }
  | {
      readonly _tag: 'Admitted'
      readonly predicates: ReadonlyArray<PostPredicate<M>>
      readonly emitted: Option.Option<ReadonlyArray<EmitOfMachine<M>>>
    }
  | { readonly _tag: 'Refused'; readonly pattern: WhyPattern }

/** Claim that a `Witness` history breaks at its last entry. */
export type WitnessClaim<M> =
  | {
      readonly _tag: 'StateInvariant'
      readonly at: ReadonlyArray<SegmentWire>
      readonly origin: 'Write' | 'Selection'
    }
  | { readonly _tag: 'Ensures'; readonly arm: TagOf<M> }
  | { readonly _tag: 'Predicate'; readonly expr: StatePredicate<M> }

export interface RecordedEntry<M> {
  readonly command: RecordedCommand<M>
  readonly outcome: Outcome<M> | RejectedOutcome
}

export interface AuthoredEntry<M> {
  readonly command: AuthoredCommand<M>
  readonly expect: Expectation<M>
}

export interface ExactEntry<M> {
  readonly command: SentCommand<M>
  readonly outcome: Outcome<M>
}

/** Unbranded data shape of a `Recorded` history. */
export interface RecordedData<M> {
  readonly _tag: 'Recorded'
  readonly format: typeof FORMAT
  readonly mode: HistoryMode
  readonly pins: Pins
  readonly previous: Option.Option<Digest<'history'>>
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<RecordedEntry<M>>
}

/** Unbranded data shape of an `Authored` history. */
export interface AuthoredData<M> {
  readonly _tag: 'Authored'
  readonly format: typeof FORMAT
  readonly mode: HistoryMode
  readonly start: StateOf<M>
  readonly invariants: ReadonlyArray<StatePredicate<M>>
  readonly entries: ReadonlyArray<AuthoredEntry<M>>
}

/** Unbranded data shape of a `Generated` history. */
export interface GeneratedData<M> {
  readonly _tag: 'Generated'
  readonly format: typeof FORMAT
  readonly mode: HistoryMode
  readonly pins: Pins
  readonly seed: number
  readonly bounds: Readonly<Record<string, number>>
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<ExactEntry<M>>
}

/** Unbranded data shape of a `Witness` history. */
export interface WitnessData<M> {
  readonly _tag: 'Witness'
  readonly format: typeof FORMAT
  readonly mode: HistoryMode
  readonly pins: Pins
  readonly claim: WitnessClaim<M>
  readonly reached: boolean
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<ExactEntry<M>>
}

declare const Made: unique symbol

/** A history decoded from bytes. Accepted by `verify`, never by `replay`, `cut`, or `adopt`. */
export type Decoded<M> = (RecordedData<M> | AuthoredData<M> | GeneratedData<M> | WitnessData<M>) & {
  readonly [Made]?: never
}

/** A `Recorded` history constructed in-process. */
export type Recorded<M> = RecordedData<M> & { readonly [Made]: true }
/** An `Authored` history constructed in-process. */
export type Authored<M> = AuthoredData<M> & { readonly [Made]: true }
/** A `Generated` history constructed in-process. */
export type Generated<M> = GeneratedData<M> & { readonly [Made]: true }
/** A `Witness` history constructed in-process. */
export type Witness<M> = WitnessData<M> & { readonly [Made]: true }

/** Any history constructed in-process. */
export type History<M> = Recorded<M> | Authored<M> | Generated<M> | Witness<M>

/** Run-produced histories that can be adopted into an `Authored` history. */
export type RunHistory<M> = Recorded<M> | Generated<M> | Witness<M>

/** Histories whose entries came from running the rule and may be replayed or cut. */
export type Replayable<M> = Recorded<M> | Generated<M>

const brandedHistories = new WeakSet<object>()

const freezeShallowDeep = (value: unknown, seen = new Set<object>()): void => {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) freezeShallowDeep(value[i], seen)
    Object.freeze(value)
    return
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) {
    for (const k of Object.keys(value)) {
      freezeShallowDeep((value as Readonly<Record<string, unknown>>)[k], seen)
    }
    Object.freeze(value)
  }
}

/** Internal: freeze and attach the in-process brand to a history value. */
export const brandHistory = <T extends object>(value: T): T & { readonly [Made]: true } => {
  freezeShallowDeep(value)
  brandedHistories.add(value)
  return value as T & { readonly [Made]: true }
}

/** Internal: runtime check that a history was constructed in-process (immune to prototype forgery). */
export const isBrandedHistory = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && brandedHistories.has(value)

/** Identity of a lowering target attached to a runner. */
export interface TargetIdentity {
  readonly id: string
  readonly version: string
}

declare const VerifiedBrand: unique symbol

/**
 * A passing verification certificate carrying the decoded history, its hash,
 * the runner's target identity, and the foreign implementation identities.
 * Cannot be passed to `replay`, `cut`, or `adopt`.
 */
export interface Verified<M> {
  readonly [VerifiedBrand]: true
  readonly history: Decoded<M>
  readonly hash: Digest<'history'>
  readonly target: Option.Option<TargetIdentity>
  readonly foreignIdentities: Readonly<Record<string, string>>
}

const verifiedHashes = new WeakMap<object, Digest<'history'>>()

/** Internal: construct a frozen, branded `Verified<M>` certificate with an immutable hash binding. */
export const brandVerified = <M>(data: Omit<Verified<M>, typeof VerifiedBrand>): Verified<M> => {
  const out = {
    history: data.history,
    hash: data.hash,
    target: data.target,
    foreignIdentities: Object.freeze({ ...data.foreignIdentities }),
  }
  Object.freeze(out)
  verifiedHashes.set(out, data.hash)
  return out as Verified<M>
}

/** Internal: read the immutable hash recorded when `value` was minted by `verify`. */
export const getVerifiedHash = (value: unknown): Option.Option<Digest<'history'>> =>
  typeof value === 'object' && value !== null
    ? Option.fromUndefinedOr(verifiedHashes.get(value))
    : Option.none()

/** Finite budget for `verify`. */
export interface VerifyBudget {
  readonly steps: number
  readonly evaluations: number
}

/**
 * The budget `verify` uses when it is given none: far above any history a
 * test writes, and finite, so a run that loops ends `Exceeded`.
 */
export const DEFAULT_BUDGET: VerifyBudget = Object.freeze({
  steps: 10_000,
  evaluations: 1_000_000,
})

/** Required byte-length and nesting-depth limits for `decode`. */
export interface DecodeOptions {
  readonly maxBytes: number
  readonly maxDepth: number
}

/** Answer returned by a prepared runner for one step. */
export type StepAnswer<M> =
  | {
      readonly _tag: 'Admitted'
      readonly next: StateOf<M>
      readonly emitted: ReadonlyArray<EmitOfMachine<M>>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire }

/** A runner prepared for the arms a history uses. */
export interface Prepared<M, R = never> {
  readonly hashes: ReadonlyMap<TagOf<M>, Option.Option<Digest<'transition'>>>
  readonly step: (
    state: StateOf<M>,
    command: SentCommand<M> | RawCommand,
  ) => Effect.Effect<StepAnswer<M>, RunFailed, R>
}

/** Anything that can execute a machine's steps for `verify`. */
export interface Runner<R = never> {
  readonly name: string
  readonly fidelity: 'full' | 'state-only'
  readonly target: Option.Option<TargetIdentity>
  readonly prepare: <M extends AnyMachine>(
    machine: M,
    arms: ReadonlyArray<TagOf<M>>,
    mode: HistoryMode,
  ) => Effect.Effect<Prepared<M, R>, LowerUnsupportedError, R>
}

/** Foreign operation implementations and their stable identities for `verify`. */
export interface ForeignService {
  readonly implementations: ForeignImplementations
  readonly identities: Readonly<Record<string, Option.Option<string>>>
}

/** Service supplying foreign operation implementations during `verify`. */
export class Foreign extends Context.Service<Foreign, ForeignService>()(
  '@doeixd/metakit/History.Foreign',
) {}

/** Outcome counts recorded during `verify`. */
export interface Reached {
  readonly admitted: number
  readonly refused: Readonly<Record<string, number>>
}

/** Skipped entry counts during `verify`. */
export interface Skipped {
  readonly rejected: number
  readonly redacted: number
  readonly tainted: number
}

/** One differing field reported by `verify`. */
export type Difference =
  | {
      readonly _tag: 'OutcomeKind'
      readonly expected: 'Admitted' | 'Refused'
      readonly actual: 'Admitted' | 'Refused'
    }
  | { readonly _tag: 'State'; readonly place: ReadonlyArray<string> }
  | { readonly _tag: 'Emitted'; readonly index: number }
  | { readonly _tag: 'Refusal'; readonly expected: WhyWire | WhyPattern; readonly actual: WhyWire }
  | { readonly _tag: 'Predicate'; readonly index: number }
  | { readonly _tag: 'Invariant'; readonly index: number }
  | { readonly _tag: 'WitnessClaim'; readonly claim: string }

/** Identity comparison between a history's pins and the running machine. */
export type VerificationIdentity =
  | { readonly _tag: 'Pinned' }
  | {
      readonly _tag: 'Drifted'
      readonly state: Option.Option<{
        readonly pinned: Digest<'schema'>
        readonly running: Digest<'schema'>
      }>
      readonly arms: ReadonlyArray<{
        readonly tag: string
        readonly pinned: Option.Option<Digest<'transition'>>
        readonly running: Option.Option<Digest<'transition'>>
      }>
      readonly foreign: ReadonlyArray<{
        readonly id: string
        readonly pinned: Option.Option<string>
        readonly running: Option.Option<string>
      }>
    }
  | { readonly _tag: 'Unhashable'; readonly arms: ReadonlyArray<string> }
  | { readonly _tag: 'Unpinned' }

/** Execution result of `verify`. */
export type VerificationRun =
  | {
      readonly _tag: 'Agreed'
      readonly fidelity: 'full' | 'state-only'
      readonly compared: number
      readonly reached: Reached
    }
  | {
      readonly _tag: 'Partial'
      readonly fidelity: 'full' | 'state-only'
      readonly compared: number
      readonly skipped: Skipped
      readonly reached: Reached
    }
  | {
      readonly _tag: 'Differs'
      readonly entry: 'start' | number
      readonly fields: ReadonlyArray<Difference>
    }
  | {
      readonly _tag: 'Unsupported'
      readonly refusal: { readonly kind: string; readonly id: string }
    }
  | {
      readonly _tag: 'Missing'
      readonly arm: string
      readonly hash: Option.Option<Digest<'transition'>>
    }
  | {
      readonly _tag: 'Exceeded'
      readonly budget: 'steps' | 'evaluations'
      readonly entry: number
      /** The limit that ran out. */
      readonly limit: number
      /** True when the caller gave no budget and `DEFAULT_BUDGET` was used. */
      readonly defaulted: boolean
    }
  | { readonly _tag: 'Failed'; readonly entry: number; readonly reason: RunFailed['reason'] }

/** Result of `History.verify`. */
export interface Verification<M> {
  readonly identity: VerificationIdentity
  readonly run: VerificationRun
  readonly verified: Option.Option<Verified<M>>
}

/** Error raised when `History.schema(machine)` refuses a Schema or arm. */
export class HistorySchemaError extends Data.TaggedError('HistorySchemaError')<{
  readonly reason:
    | 'unwrapped-redacted'
    | 'redacted-key'
    | 'unsupported-declaration'
    | 'custom-codec'
    | 'unguarded-dynamic'
    | 'secret-flow'
  readonly place: ReadonlyArray<string>
  readonly detail: string
}> {
  override get message(): string {
    const where = this.place.length === 0 ? 'root' : this.place.join('.')
    return `[metakit/history] ${this.reason} at ${where}: ${this.detail}`
  }
}

/** Error raised when decoding a history JSON fails. */
export class HistoryDecodeError extends Data.TaggedError('HistoryDecodeError')<{
  readonly phase:
    | 'bytes'
    | 'depth'
    | 'json'
    | 'format'
    | 'schema'
    | 'expr'
    | 'write-place'
    | 'envelope'
  readonly detail: string
}> {
  override get message(): string {
    return `[metakit/history] decode (${this.phase}): ${this.detail}`
  }
}

/** Error raised when encoding a history fails. */
export class HistoryEncodeError extends Data.TaggedError('HistoryEncodeError')<{
  readonly phase: 'expr' | 'schema' | 'hash'
  readonly entry?: number | undefined
  readonly detail: string
}> {
  override get message(): string {
    const at = this.entry === undefined ? '' : ` at entry ${this.entry}`
    return `[metakit/history] encode (${this.phase})${at}: ${this.detail}`
  }
}

/** Error raised when recording a step cannot represent a value or place. */
export class UnrecordableError extends Data.TaggedError('UnrecordableError')<{
  readonly reason: 'unobservable' | 'unregistered-symbol' | 'unencodable'
  readonly at: ReadonlyArray<string>
}> {
  override get message(): string {
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/history] unrecordable (${this.reason}) at ${where}`
  }
}

/** Error raised when `replay` or `cut` cannot apply a write or index. */
export class ReplayError extends Data.TaggedError('ReplayError')<{
  readonly reason: 'has-previous' | 'out-of-range' | 'write-failed' | 'unbranded' | 'invalid-origin'
  readonly entry?: number | undefined
  readonly at: ReadonlyArray<string>
}> {
  override get message(): string {
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/history] replay (${this.reason}) at ${where}`
  }
}

/** Error raised when `adopt` refuses an unbranded, non-run, or `Rejected`-holding history. */
export class AdoptError extends Data.TaggedError('AdoptError')<{
  readonly reason: 'unbranded' | 'invalid-origin' | 'rejected-entry'
  readonly entry?: number | undefined
}> {
  override get message(): string {
    const at = this.entry === undefined ? '' : ` at entry ${this.entry}`
    return `[metakit/history] adopt (${this.reason})${at}`
  }
}

/** Error raised when a runner fails during `step`. */
export class RunFailed extends Data.TaggedError('RunFailed')<{
  readonly reason: 'crashed' | 'invalid-answer' | 'internal'
  readonly at: ReadonlyArray<string>
}> {
  override get message(): string {
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/history] runner failed (${this.reason}) at ${where}`
  }
}

/** Error raised when `History.witness` cannot confirm the witness claim. */
export class WitnessError extends Data.TaggedError('WitnessError')<{
  readonly reason: 'no-witness' | 'claim-did-not-stand' | 'unhashable'
  readonly arm: string
}> {
  override get message(): string {
    return `[metakit/history] witness (${this.reason}) for arm "${this.arm}"`
  }
}

export type { CheckingStage }
