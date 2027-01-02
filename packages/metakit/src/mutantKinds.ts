/**
 * Closed taxonomy, locations, status types, calibration outcomes, and
 * redaction-safe formatting helpers for MetaKit definition mutants.
 */
import { Data, Option } from 'effect'
import type * as History from './history.js'
import type { PassMeta } from './passes/error.js'
import type * as Law from './passes/laws.js'
import type { WitnessReport } from './prove.js'
import type * as Verdict from './verdict.js'

/** All 13 expression-level mutant kinds. */
export const EXPR_MUTANT_KINDS = [
  'drop-conjunct',
  'drop-disjunct',
  'swap-bool-connective',
  'negate-predicate',
  'const-bool',
  'flip-comparison-strictness',
  'flip-comparison-direction',
  'negate-equality',
  'swap-arithmetic',
  'mutate-number-literal',
  'swap-if-branches',
  'mutate-null-op',
  'mutate-match',
] as const

/** Expression-level mutant kind. */
export type ExprMutantKind = (typeof EXPR_MUTANT_KINDS)[number]

/** All 16 transition-level mutant kinds (13 expression + 3 transition). */
export const TRANSITION_MUTANT_KINDS = [
  ...EXPR_MUTANT_KINDS,
  'drop-write',
  'drop-emit',
  'drop-ensures',
] as const

/** Transition-level mutant kind. */
export type TransitionMutantKind = (typeof TRANSITION_MUTANT_KINDS)[number]

/** Closed union of all 16 mutant kinds. */
export type MutantKind = TransitionMutantKind

/** All 16 mutant kinds in canonical order. */
export const MUTANT_KINDS: ReadonlyArray<MutantKind> = TRANSITION_MUTANT_KINDS

/** Where in a definition a mutation was applied. */
export type MutantLocation = Data.TaggedEnum<{
  Expr: { readonly nodePath: ReadonlyArray<number> }
  When: { readonly nodePath: ReadonlyArray<number> }
  Write: {
    readonly target: ReadonlyArray<string>
    readonly index: number
    readonly nodePath: ReadonlyArray<number>
  }
  EmitWhen: {
    readonly tag: string
    readonly index: number
    readonly nodePath: ReadonlyArray<number>
  }
  EmitField: {
    readonly tag: string
    readonly index: number
    readonly field: string
    readonly nodePath: ReadonlyArray<number>
  }
  Ensures: { readonly nodePath: ReadonlyArray<number> }
  /** The condition of one alternative of a `choose` arm: its position and the phase it enters. */
  Case: { readonly index: number; readonly to: string; readonly nodePath: ReadonlyArray<number> }
  MachineArm: { readonly arm: string; readonly inner: MutantLocation }
}>

export const MutantLocation = /* @__PURE__ */ Data.taggedEnum<MutantLocation>()

/** A valid, assembled structural mutant of `Def`. */
export interface Mutant<Def> {
  readonly _tag: 'Mutant'
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly definition: Def
}

/** A mutant rejected at definition/assembly time (never executed or proved). */
export interface InvalidMutant {
  readonly _tag: 'InvalidMutant'
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly reason: string
}

/** Either a valid structural mutant or one rejected at definition/assembly time. */
export type GeneratedMutant<Def> = Mutant<Def> | InvalidMutant

interface GeneratedMutantDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: GeneratedMutant<this['A']>
}

export const GeneratedMutant = /* @__PURE__ */ Data.taggedEnum<GeneratedMutantDefinition>()

/** Options bounding and filtering mutant generation. */
export interface MutantGenerateOptions {
  /**
   * Maximum number of mutants to keep. Default 256 (expr/transition) or 512 (machine). Past it,
   * a seeded sample over the arms and kinds is kept, not the first in generation order.
   */
  readonly maxMutants?: number
  /** Seed of the sample a cap draws. Default 1. */
  readonly seed?: number
  /** Maximum AST depth to traverse. Default 64. */
  readonly maxDepth?: number
  /** Restrict generation to these mutant kinds. Default: all kinds. */
  readonly kinds?: ReadonlyArray<MutantKind>
  /** Include mutations inside `ensures` and `drop-ensures`. Default `true`. */
  readonly includeEnsures?: boolean
}

/** Result of generating mutants for a definition. */
export interface MutantSet<Def> {
  readonly mutants: ReadonlyArray<GeneratedMutant<Def>>
  /** True iff a cap kept fewer than were found. */
  readonly truncated: boolean
  /** How many found were left out: `mutants.length + skippedByCap` were found. */
  readonly skippedByCap: number
  /** The seed a capped sample was drawn with (the same seed gives the same sample). */
  readonly seed: number
}

/** Result of verifying the suite against the original definition before running mutants. */
export interface MutantBaseline {
  /** True iff every history/case agreed on the original with no execution failure. */
  readonly ok: boolean
  /** Indices of histories/cases that failed on the original and are excluded from crediting kills. */
  readonly failedIndices: ReadonlyArray<number>
  /** Non-fatal baseline diagnostics (e.g. `Exceeded`, `Unsupported`, `Partial` with `compared === 0`). */
  readonly warnings: ReadonlyArray<string>
}

/** What killed a mutant. */
export type MutantKiller<M extends History.AnyMachine = History.AnyMachine> = Data.TaggedEnum<{
  /** A History that passed on the original disagreed when verified against the mutated machine. */
  History: {
    readonly index: number
    readonly label: Option.Option<string>
    readonly history: History.History<M> | History.Decoded<M>
    readonly entry: 'start' | number
    readonly verification: History.Verification<M>
  }
  /** The prover refuted the mutated transition/machine (invariant or `ensures` broken). */
  Proof: {
    readonly arm: Option.Option<string>
    readonly verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>
    readonly witness: Option.Option<WitnessReport>
  }
  /** Concrete evaluation on a supplied input/environment disagreed with the original. */
  Evaluation: {
    readonly envIndex: number
    /** Live in-memory value; callers must not serialize raw if Schema contains `Schema.Redacted`. */
    readonly env: unknown
    readonly original: unknown
    readonly mutated: unknown
  }
}>

interface MutantKillerDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: MutantKiller<
    this['A'] extends History.AnyMachine ? this['A'] : History.AnyMachine
  >
}

export const MutantKiller = /* @__PURE__ */ Data.taggedEnum<MutantKillerDefinition>()

/** Closed classification of one mutant. */
export type MutantStatus<M extends History.AnyMachine = History.AnyMachine> = Data.TaggedEnum<{
  Killed: { readonly killer: MutantKiller<M> }
  /** Only when the equivalence prover returned an unconditional `Verdict.True` (Rule 24). */
  Equivalent: { readonly proof: Verdict.Verdict<Readonly<Record<string, unknown>>> }
  /** Rejected at definition/assembly time. */
  Invalid: { readonly reason: string }
  /** No history killed it, and one stopped at an answer that cannot be compared: neither killed nor survived. */
  Incomparable: {
    readonly index: number
    readonly label: Option.Option<string>
    readonly entry: number
  }
  /** Neither killed, invalid, incomparable, nor proved equivalent. */
  Survived: {
    /** Replayed distinguishing input if the equivalence prover refuted equivalence (live in-memory value; do not serialize raw). */
    readonly distinguishingWitness: Option.Option<Readonly<Record<string, unknown>>>
    /** Reason if the equivalence prover was asked and returned `Unknown` (or budget cap reached). */
    readonly equivalenceUnknown: Option.Option<string>
  }
}>

interface MutantStatusDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: MutantStatus<
    this['A'] extends History.AnyMachine ? this['A'] : History.AnyMachine
  >
}

export const MutantStatus = /* @__PURE__ */ Data.taggedEnum<MutantStatusDefinition>()

/** One classified mutant in a report. */
export interface MutantEntry<Def, M extends History.AnyMachine = History.AnyMachine> {
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly status: MutantStatus<M>
  readonly mutant: Option.Option<Mutant<Def>>
}

/** Per-kind counts in a `MutantReport`. */
export interface MutantKindCounts {
  readonly killed: number
  readonly equivalent: number
  readonly invalid: number
  readonly incomparable: number
  readonly survived: number
}

/** Aggregate summary of a `MutantReport`. */
export interface MutantSummary {
  readonly total: number
  readonly killed: number
  readonly equivalent: number
  readonly invalid: number
  readonly incomparable: number
  readonly survived: number
  readonly truncated: boolean
  readonly skippedByCap: number
  /** The seed the cap's sample was drawn with. */
  readonly seed: number
  /** `killed / (killed + survived)`: none when no mutant was killed or survived, so nothing was scored. */
  readonly score: Option.Option<number>
}

/** Classification report over all generated mutants of a definition. */
export interface MutantReport<Def, M extends History.AnyMachine = History.AnyMachine> {
  readonly baseline: MutantBaseline
  readonly entries: ReadonlyArray<MutantEntry<Def, M>>
  readonly summary: MutantSummary
  readonly byKind: Readonly<Record<MutantKind, MutantKindCounts>>
  /** Human-readable summary; every runtime `Redacted` value prints as `REDACTED_MARKER`. */
  readonly format: () => string
}

/** Outcome of calibrating one mutant against `Law.runs`. */
export type CalibrationOutcome = Data.TaggedEnum<{
  Caught: { readonly failure: Law.LawFailure }
  Declined: { readonly declined: number }
  NotReaching: { readonly reason: string }
  Invalid: { readonly reason: string }
  Missed: { readonly checked: number }
}>

export const CalibrationOutcome = /* @__PURE__ */ Data.taggedEnum<CalibrationOutcome>()

/** One mutant entry in a `CalibrationReport`. */
export interface CalibrationEntry {
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly outcome: CalibrationOutcome
}

/** Per-kind summary in a `CalibrationReport`. */
export interface CalibrationKindSummary {
  readonly kind: MutantKind
  readonly caught: number
  readonly declined: number
  readonly notReaching: number
  readonly invalid: number
  readonly missed: number
  readonly notReachingReason: Option.Option<string>
}

/** Report returned by `calibrateLawRuns`. */
export interface CalibrationReport {
  readonly pass: PassMeta
  readonly entries: ReadonlyArray<CalibrationEntry>
  readonly byKind: ReadonlyArray<CalibrationKindSummary>
  /**
   * True iff some mutant was `Caught`, and every mutant kind present was either `Caught` at least once
   * or had every entry explicitly recorded as `NotReaching` (a kind with all `Invalid`,
   * `Declined`, or `Missed` fails `ok`).
   */
  readonly ok: boolean
  readonly format: () => string
}

/** Human-readable slot prefix for a `MutantLocation`. */
const formatLocation = (location: MutantLocation): string =>
  MutantLocation.$match(location, {
    Expr: () => 'expr',
    When: () => 'when',
    Write: ({ target, index }) => `write[${index}:${target.join('.')}]`,
    EmitWhen: ({ tag, index }) => `emit[${index}:${tag}].when`,
    EmitField: ({ tag, index, field }) => `emit[${index}:${tag}].${field}`,
    Ensures: () => 'ensures',
    Case: ({ index, to }) => `case[${index}:${to}]`,
    MachineArm: ({ arm, inner }) => `${arm}:${formatLocation(inner)}`,
  })

/** Deterministic human-readable mutant identifier. */
export const makeMutantId = (location: MutantLocation, kind: MutantKind, index: number): string =>
  `${formatLocation(location)}:${kind}@${index}`

/** Initialize an empty per-kind counter record covering all 16 `MutantKind`s. */
export const emptyByKind = (): Record<
  MutantKind,
  { killed: number; equivalent: number; invalid: number; incomparable: number; survived: number }
> =>
  Object.fromEntries(
    MUTANT_KINDS.map(kind => [
      kind,
      { killed: 0, equivalent: 0, invalid: 0, incomparable: 0, survived: 0 },
    ]),
  ) as Record<
    MutantKind,
    { killed: number; equivalent: number; invalid: number; incomparable: number; survived: number }
  >
