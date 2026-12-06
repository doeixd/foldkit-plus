/**
 * The types of phases: the references `Machine.phases` returns,
 * the edges a transition built with `from` records, and what its callbacks
 * are given and give back. `machinePhases.ts` builds them.
 */
import { Data } from 'effect'
import type { Option, Schema } from 'effect'
import type { DiscriminantKey } from './build.js'
import type { ExprInput } from './ops/core.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import type * as Transition from './transition.js'
import type { ReplaceFields } from './transitionReplace.js'
import type {
  NoSupplied,
  TransitionEnv,
  TransitionPaths,
  WriteEquation,
} from './transitionShape.js'

/**
 * One phase of a machine: a literal of its phase field, or a variant of the
 * tagged union there, named by the value `Machine.phases` returned
 * (`phase.Editing`), never by its text. `Value` is what the field holds in
 * the phase: the literal, or the variant with its fields.
 */
export interface Phase<State, Name extends string, Value = Name> {
  readonly _tag: 'Phase'
  readonly name: Name
  /** Ties the reference to the state of the machine whose phase it is. */
  readonly _state?: (state: State) => State
  /** What the phase field holds in this phase. */
  readonly _value?: () => Value
}

/** The discriminant key of a struct union `P`, or `never` for string literals or undiscriminated structs. */
export type PhaseDiscriminant<P> = [P] extends [string] ? never : DiscriminantKey<P>

/** What a phase field may hold: string literals, or discriminated structs. */
export type PhaseField = string | object

/** The name of each phase a field holding `P` has: a literal, or a variant's discriminant value. */
export type PhaseName<P> = [P] extends [string]
  ? P
  : PhaseDiscriminant<P> extends infer D extends keyof P
    ? P[D] & string
    : never

/** What a field holding `P` holds in the phases named `N`: those literals, or those variants. */
export type Held<P, N> = [P] extends [string]
  ? Extract<P, N>
  : PhaseDiscriminant<P> extends infer D extends string
    ? Extract<P, { readonly [K in D]: N }>
    : never

/** One reference per phase of a field holding `P`, keyed by its name. */
export type PhaseRefs<State, P> = {
  readonly [N in PhaseName<P>]: Phase<State, N, Held<P, N>>
}

/** One edge of a phase transition: the phases it leaves, the phase it enters, and when it is taken. */
export interface PhaseEdge<State, Input, Name extends string> {
  readonly from: ReadonlyArray<Phase<State, Name, unknown>>
  readonly to: Phase<State, Name, unknown>
  /** Its `from`, its own condition, and the negation of every earlier alternative's: at most one edge of a transition holds. */
  readonly when: ExprType<TransitionEnv<State, Input>, boolean | null>
  /** Which alternative the edge is, as a diagram names it. */
  readonly taken: Taken<TransitionEnv<State, Input>>
}

/**
 * How an edge of a phase transition was given: with `to` (taken wherever
 * its transition is), as an alternative `when` its own `condition` holds,
 * or as the `otherwise` alternative. A reader prints the condition
 * (`Expr.show`); the edge holds the term.
 */
export type Taken<Env> = Data.TaggedEnum<{
  To: {}
  When: { readonly condition: ExprType<Env, boolean | null> }
  Otherwise: {}
}>

interface TakenDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Taken<this['A']>
}

export const Taken = Data.taggedEnum<TakenDefinition>()

/** What a transition built with `from` records of its phases. */
export interface PhaseEdges<State, Input, Name extends string> {
  /** Every phase of the field, in the order the Schema declares them. */
  readonly phases: ReadonlyArray<Phase<State, Name, unknown>>
  /** The path that holds the phase's name: the field, or a union's tag in it. */
  readonly path: ReadonlyArray<string>
  readonly edges: ReadonlyArray<PhaseEdge<State, Input, Name>>
}

/** A transition built with `from`: an ordinary `Transition` that also carries its edges. */
export type PhaseTransition<
  State,
  Input,
  Name extends string,
  InputServices = never,
> = Transition.Transition<State, Input, never, NoSupplied, InputServices> & {
  readonly phaseEdges: PhaseEdges<State, Input, Name>
}

type Writes<State, Input> = ReadonlyArray<WriteEquation<State, Input, unknown, NoSupplied>>

/**
 * What a transition's callbacks are given: the paths of `{ state, input }`,
 * and `variant`, the phase field as it is in the phases the transition
 * leaves. Where those are variants of a union, `variant` reaches their own
 * fields (`variant.draft`), which the union's path does not.
 */
export type PhaseEnv<State, Input, H> = TransitionPaths<State, Input, NoSupplied> & {
  readonly variant: PathAccessor<TransitionEnv<State, Input>, H, true>
}

/** Whether a phase whose field holds `V` has fields of its own: a variant that has any besides its discriminant. */
type Carries<V, D extends PropertyKey> = [V] extends [string]
  ? false
  : [keyof Omit<V, D>] extends [never]
    ? false
    : true

/**
 * How a transition from the phases `L` into `N` gives `N`'s fields:
 * `required` for a variant with fields it enters, `optional` where it leaves
 * only `N` (without them it keeps the variant as it is), `none` otherwise.
 */
type Gives<P, L extends string, N extends string> =
  Carries<Held<P, N>, PhaseDiscriminant<P>> extends true
    ? [L] extends [N]
      ? [N] extends [L]
        ? 'optional'
        : 'required'
      : 'required'
    : 'none'

type Fields<State, Input, P, N extends string> = ReplaceFields<
  TransitionEnv<State, Input>,
  Held<P, N>,
  PhaseDiscriminant<P>
>

/**
 * What a transition from `L` into `N` gives besides the phase: its writes,
 * and, for a variant with fields, those fields as `with`.
 */
export type Entry<State, Input, P, L extends string, N extends string> = {
  readonly required: {
    readonly with: Fields<State, Input, P, N>
    readonly writes?: Writes<State, Input>
  }
  readonly optional:
    | Writes<State, Input>
    | { readonly with: Fields<State, Input, P, N>; readonly writes?: Writes<State, Input> }
  readonly none: Writes<State, Input>
}[Gives<P, L, N>]

/** The fields of the variant an alternative enters, where it gives them. */
type With<State, Input, P, L extends string, N extends string> = {
  readonly required: { readonly with: Fields<State, Input, P, N> }
  readonly optional: { readonly with?: Fields<State, Input, P, N> }
  readonly none: { readonly with?: never }
}[Gives<P, L, N>]

/** An alternative of `choose` from the phases `L`, taken where `when` holds and no earlier one did. */
export type Alternative<
  State,
  Input,
  P,
  L extends string,
  N extends string = PhaseName<P>,
> = N extends unknown
  ? {
      readonly when: ExprInput<TransitionEnv<State, Input>, boolean | null>
      readonly to: Phase<State, N, Held<P, N>>
      readonly writes?: Writes<State, Input>
    } & With<State, Input, P, L, N>
  : never

/** The last alternative of `choose`, taken where no earlier one is. */
export type Otherwise<
  State,
  Input,
  P,
  L extends string,
  N extends string = PhaseName<P>,
> = N extends unknown
  ? {
      readonly otherwise: true
      readonly to: Phase<State, N, Held<P, N>>
      readonly writes?: Writes<State, Input>
    } & With<State, Input, P, L, N>
  : never

/** The alternatives of `choose`: conditions in order, and at most one `otherwise`, last. */
export type Alternatives<State, Input, P, L extends string> =
  | readonly [...ReadonlyArray<Alternative<State, Input, P, L>>, Otherwise<State, Input, P, L>]
  | ReadonlyArray<Alternative<State, Input, P, L>>

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

/** The transitions that leave the phases `L` given to `from`. */
export interface From<S extends Schema.Top, I extends Schema.Top, P, L extends string> {
  /** The same phases, for a message that carries `input`. */
  readonly input: <Next extends Schema.Top>(input: Next) => From<S, Next, P, L>
  /**
   * The transition into `target`, with what `apply` gives besides the phase:
   * writes, and the fields of a variant that has any, as `with`. A
   * transition from `target` alone to itself that gives no `with` writes no
   * phase: the variant stays as it is.
   */
  readonly to: <N extends PhaseName<P>>(
    target: Phase<S['Type'], N, Held<P, N>>,
    ...apply: Gives<P, L, N> extends 'required'
      ? [
          apply: (
            env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
          ) => Entry<S['Type'], I['Type'], P, L, N>,
        ]
      : [
          apply?: (
            env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
          ) => Entry<S['Type'], I['Type'], P, L, N>,
        ]
  ) => PhaseTransition<S['Type'], I['Type'], PhaseName<P>, ServicesOf<I>>
  /**
   * One transition with several outcomes: the first alternative whose `when`
   * holds is taken, so alternatives are disjoint by their order. Without an
   * `otherwise`, the message is refused where no condition holds.
   */
  readonly choose: (
    alternatives: (
      env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
    ) => Alternatives<S['Type'], I['Type'], P, L>,
  ) => PhaseTransition<S['Type'], I['Type'], PhaseName<P>, ServicesOf<I>>
}

/** The phases of a field and the builder of transitions between them. */
export interface Phases<S extends Schema.Top, P> {
  readonly phase: PhaseRefs<S['Type'], P>
  /**
   * A rule of the state scoped to one phase: true outside it, and `holds` of
   * the field as the phase holds it inside it, so a variant's own fields are
   * read where they are there (`Expr.refine($ => within(phase.Confirming,
   * confirming => …))`).
   */
  readonly within: <N extends PhaseName<P>>(
    phase: Phase<S['Type'], N, Held<P, N>>,
    holds: (variant: PathAccessor<S['Type'], Held<P, N>>) => ExprInput<S['Type'], boolean | null>,
  ) => ExprType<S['Type'], boolean | null>
  readonly from: <
    const Refs extends readonly [
      Phase<S['Type'], PhaseName<P>, unknown>,
      ...ReadonlyArray<Phase<S['Type'], PhaseName<P>, unknown>>,
    ],
  >(
    ...from: Refs
  ) => From<S, Schema.Struct<{}>, P, Refs[number]['name']>
}
