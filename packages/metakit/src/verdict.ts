/**
 * A reader's answer to "does it hold", for a reader that does not run the
 * term. A predicate holds only where it evaluates to `true`.
 *
 * - `True`: it holds in every environment the reader was asked about.
 * - `False`: the reader knows one where it does not, because it is false,
 *   null or refused there; `witness` is its evidence where the reader has one
 *   (the judge's refusal, the prover's counterexample).
 * - `Unknown`: the reader cannot tell, and only that.
 *
 * What a term evaluates to is not a verdict: `Unknown` is never `null`, and
 * `False` does not say the value was `false`.
 */
import { Data, Option } from 'effect'

/** Which tier established a `True` verdict. */
export type ProofTier = 'concrete' | 'interval' | 'zone' | 'z3' | 'solver'

export interface SolverEvidence {
  readonly backend: string
  readonly encoding: string
}

/** An assumption a `True` proof verdict rests on. */
export interface AssumedFact {
  readonly kind: 'whole-slot' | 'declared' | 'trusted'
  readonly detail: string
}

/** Evidence attached to a `True` verdict from a static checker or prover. */
export interface ProofEvidence {
  readonly _tag: 'Proved'
  readonly tier: ProofTier
  readonly solver?: SolverEvidence
  readonly assumptions?: ReadonlyArray<AssumedFact>
  /**
   * The goal holds because no step it is asked about can commit: the Schemas,
   * the guard and the writes' own checks contradict. True, and almost always
   * a mistake in the guard, so a reader reports it apart from a proof.
   */
  readonly vacuous?: true
}

export const Proved = (
  tier: ProofTier,
  solver?: SolverEvidence,
  assumptions?: ReadonlyArray<AssumedFact>,
): ProofEvidence => ({
  _tag: 'Proved',
  tier,
  ...(solver === undefined ? {} : { solver }),
  ...(assumptions === undefined || assumptions.length === 0 ? {} : { assumptions }),
})

/**
 * A goal left to something else: a higher tier when a lower one returns
 * `Unknown`, or, for `walk`, a test that runs steps in several orders
 * (`@doeixd/metakit/temporal`). `kind` says why the reader left it:
 *
 * - `missing-env`: a value the goal reads is not in the environment.
 * - `opaque`: the goal reads a term the reader cannot see into.
 * - `nonlinear`: the solver could not decide the arithmetic.
 * - `budget`: the reader ran out of time.
 * - `unsupported`: the reader does not model an operator, a construct or a
 *   Schema check the goal reads.
 * - `refused`: evaluation may give no value or refuse where the goal reads
 *   (null, absent, NaN, past the safe range, text holding a NUL), and the
 *   reader cannot tell whether it does.
 * - `imprecise`: the reader models everything the goal reads, but what it
 *   keeps of the values (intervals, the cases it splits) cannot tell.
 * - `unreplayed`: the checker or solver refuted a goal in its model but
 *   replayed no counterexample in an environment the Schemas accept.
 * - `walk`: a test must run steps in several orders.
 */
export interface Obligation {
  readonly kind:
    | 'missing-env'
    | 'opaque'
    | 'nonlinear'
    | 'budget'
    | 'unsupported'
    | 'refused'
    | 'imprecise'
    | 'unreplayed'
    | 'walk'
  readonly detail: string
}

export type Verdict<W = unknown> = Data.TaggedEnum<{
  readonly True: { readonly evidence: Option.Option<ProofEvidence> }
  readonly False: { readonly witness: Option.Option<W> }
  readonly Unknown: {
    readonly reason: string
    readonly obligation: Option.Option<Obligation>
  }
}>

interface VerdictDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Verdict<this['A']>
}

const Constructors = Data.taggedEnum<VerdictDefinition>()

export const True = <W = never>(
  evidence: Option.Option<ProofEvidence> = Option.none(),
): Verdict<W> => Constructors.True<W>({ evidence })

export const False = <W = unknown>(witness: Option.Option<W> = Option.none()): Verdict<W> =>
  Constructors.False<W>({ witness })

export const Unknown = <W = never>(
  reason: string,
  obligation: Option.Option<Obligation> = Option.none(),
): Verdict<W> => Constructors.Unknown<W>({ reason, obligation })

export const isTrue = <W>(
  verdict: Verdict<W>,
): verdict is Extract<Verdict<W>, { readonly _tag: 'True' }> => Constructors.$is('True')(verdict)

export const isFalse = <W>(
  verdict: Verdict<W>,
): verdict is Extract<Verdict<W>, { readonly _tag: 'False' }> => Constructors.$is('False')(verdict)

export const isUnknown = <W>(
  verdict: Verdict<W>,
): verdict is Extract<Verdict<W>, { readonly _tag: 'Unknown' }> =>
  Constructors.$is('Unknown')(verdict)

export const match = <W, A>(
  verdict: Verdict<W>,
  cases: {
    readonly True: (v: Extract<Verdict<W>, { readonly _tag: 'True' }>) => A
    readonly False: (v: Extract<Verdict<W>, { readonly _tag: 'False' }>) => A
    readonly Unknown: (v: Extract<Verdict<W>, { readonly _tag: 'Unknown' }>) => A
  },
): A => Constructors.$match(verdict, cases) as A
