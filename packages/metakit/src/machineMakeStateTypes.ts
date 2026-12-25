/**
 * The transition, choice, and answer builder types of a machine that declares
 * its own states (`Machine.make({ states })`). `machineMakeStateShapeTypes.ts`
 * holds the state shapes and lifted arm specs; `machineMakeStates.ts` builds them.
 */
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import type {
  ChildKeys,
  FieldKeys,
  MemberType,
  OptionalFieldKeys,
  RequiredFieldKeys,
  StateOf,
  StateRefs,
  StateShape,
  StatesSpec,
  StateValue,
} from './machineMakeStateShapeTypes.js'
import type { Phase, PhaseTransition } from './machinePhaseTypes.js'
import type {
  AnyTransition,
  Arms,
  InternalArm,
  lowerStates,
  Machine,
  Placement,
} from './machineTypes.js'
import type { ExprInput } from './ops/core.js'
import type { Path, PathAccessor, Read } from './path.js'
import type { NoSupplied, TransitionEnv } from './transitionShape.js'

export type {
  AnyEachPlace,
  ArmFrom,
  ArmKind,
  ArmOrigin,
  ArmSpec,
  ChildKeys,
  ChildValue,
  EachPlace,
  FieldKeys,
  Member,
  MemberType,
  OptionalField,
  OptionalFieldKeys,
  OwnSpecs,
  PlacedSpecs,
  RequiredFieldKeys,
  ShapeMember,
  StateFields,
  StateOf,
  StateRef,
  StateRefs,
  StateShape,
  StatesMachine,
  StatesSpec,
  StateValue,
} from './machineMakeStateShapeTypes.js'

type AnyMachine = Machine<unknown, Readonly<Record<string, AnyTransition<unknown>>>>

/** What `Machine.make` hands the lowering of the states it is given. */
export interface StatesConfig {
  readonly states: States<StateShape, StatesSpec>
  readonly start?: unknown
  readonly transitions?: (env: StatesEnv<StateShape>) => Readonly<Record<string, unknown>>
  readonly answers?: (
    env: AnswersEnv<StateShape, Readonly<Record<string, unknown>>>,
  ) => ReadonlyArray<StateAnswers<unknown, string, string>>
}

/**
 * A machine's states, as `Machine.states` gives them to `Machine.make`: each
 * state with its members, and the lowering that builds the machine from
 * them, so a page that never declares states loads none of it. `Shape` is
 * what the machine's types read; `Spec`, the members as given, is read only
 * for the transitions of the children it places.
 */
export interface States<Shape extends StateShape, Spec extends StatesSpec> {
  readonly spec: StatesSpec
  readonly _shape?: () => Shape
  readonly _spec?: () => Spec
  readonly [lowerStates]: (
    config: StatesConfig,
    make: <Own extends object>(
      config: {
        readonly state: Schema.Top
        readonly start?: unknown
        readonly transitions: Readonly<Record<string, AnyTransition<unknown>>>
      },
      placed: { readonly places: ReadonlyArray<Placement>; readonly own: Own },
    ) => AnyMachine & Own,
  ) => AnyMachine & { readonly states: StateRefs<StateShape> }
}

/** One of this machine's own transition arms, referenced by value in `state.<Name>.answers(...)`. */
export interface AnswerRef<State, Tag extends string = string> {
  readonly _tag: 'Transition'
  readonly name: Tag
  readonly when: Expr.Expr<TransitionEnv<State, never, never>, boolean | null>
}

/** Which transitions answer the work a named state runs (declared via `state.<Name>.answers(...)`). */
export interface StateAnswers<State, N extends string, Tag extends string> {
  readonly state: Phase<State, N, unknown>
  readonly answers: ReadonlyArray<AnswerRef<State, Tag>>
}

/**
 * The state `N` as `answers`'s callback sees it: `state.<Name>.answers(...)`
 * only accepts this machine's own transition arms (whose tags are `OwnTags`),
 * so an error lands on the bad argument rather than cascading to `Machine.make`.
 */
export type AnswerStateRef<
  Shape extends StateShape,
  N extends keyof Shape & string,
  OwnTags extends string,
> = Phase<StateOf<Shape>, N, StateValue<Shape, N>> & {
  readonly answers: <
    const Refs extends readonly [
      AnswerRef<StateOf<Shape>, OwnTags>,
      ...ReadonlyArray<AnswerRef<StateOf<Shape>, OwnTags>>,
    ],
  >(
    ...refs: Refs
  ) => StateAnswers<StateOf<Shape>, N, Refs[number]['name']>
}

/** What a machine's `answers` callback is handed: its states and its own named transition arms. */
export interface AnswersEnv<
  Shape extends StateShape,
  Own extends Readonly<Record<string, unknown>>,
> {
  readonly state: {
    readonly [N in keyof Shape & string]: AnswerStateRef<Shape, N, keyof Own & string>
  }
  readonly transitions: Arms<Own>
}

/** The union of transition tags declared as answers across `Answers`. */
export type AnswerTagsOf<
  Answers extends ReadonlyArray<{
    readonly answers: ReadonlyArray<{ readonly name: string }>
  }>,
> = Answers[number]['answers'][number]['name']

type Env<Shape extends StateShape, Input> = TransitionEnv<StateOf<Shape>, Input>

/**
 * What a transition's callbacks are handed: `state`, the machine in the
 * states it leaves (so a field those states hold is read by name), and its
 * `input`.
 */
export interface StepPaths<Shape extends StateShape, Input, L extends keyof Shape & string> {
  readonly state: PathAccessor<Env<Shape, Input>, StateValue<Shape, L>, true>
  readonly input: PathAccessor<Env<Shape, Input>, Input>
  readonly supplied: PathAccessor<Env<Shape, Input>, NoSupplied>
}

/** The plain fields of state `N`, each an expression of the step. */
type Given<Shape extends StateShape, Input, N extends keyof Shape> = {
  readonly [F in RequiredFieldKeys<Shape[N]>]: ExprInput<
    Env<Shape, Input>,
    Read<MemberType<Shape[N][F]>>
  >
} & {
  readonly [F in OptionalFieldKeys<Shape[N]>]?: ExprInput<
    Env<Shape, Input>,
    Read<MemberType<Shape[N][F]>> | null
  >
}

type Stays<L, N> = [L] extends [N] ? ([N] extends [L] ? true : false) : false

/**
 * What `to`'s callback may not give, each refused on its own key with the
 * rule it breaks: a child, which only its own transitions write, and a
 * member the state does not hold.
 */
type Refused<R, Fields> =
  // A path read whole (`({ input }) => input`) gives the fields it holds; the step reads only the state's.
  R extends Path<never, unknown>
    ? unknown
    : {
        // A rule written as an object's key, not a literal: a literal intersected with the
        // value's own type can reduce the whole return to `never`, which hides the key.
        readonly [F in Exclude<keyof R, FieldKeys<Fields>>]: F extends ChildKeys<Fields>
          ? { readonly 'Machine.make: a child is written only by its own transitions': never }
          : { readonly 'Machine.make: not a field of this state': never }
      }

/**
 * The callback `to` takes besides the state it enters: it gives the fields
 * of that state, or, for a transition that stays in its one state, the
 * fields it changes. A child is never given: it starts at its own start, and
 * only its own transitions change it. `R` is what the callback gives, so a
 * key it should not give is an error on that key. Entering a state with no
 * fields takes no callback.
 */
export type StateEntry<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  N extends keyof Shape & string,
  R = unknown,
> =
  Stays<L, N> extends true
    ? (
        paths: StepPaths<Shape, Input, L>,
      ) => R & Partial<Given<Shape, Input, N>> & Refused<R, Shape[N]>
    : [FieldKeys<Shape[N]>] extends [never]
      ? (paths: StepPaths<Shape, Input, L>) => {
          readonly 'Machine.make: a state with no fields is entered by its name alone': never
        }
      : (paths: StepPaths<Shape, Input, L>) => R & Given<Shape, Input, N> & Refused<R, Shape[N]>

/**
 * `StateEntry` for `Target`, or a permissive callback when `Target` is already
 * in error (`any` from a misspelled state, or a phase of another machine), so
 * a bad target produces only the error on the target and no cascading errors
 * on the callback or its destructured parameters.
 */
type EntryFor<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  Target,
  R,
> = 0 extends 1 & Target
  ? (paths: StepPaths<Shape, Input, L>) => unknown
  : Target extends Phase<StateOf<Shape>, infer N extends keyof Shape & string, unknown>
    ? StateEntry<Shape, Input, L, N, R>
    : (paths: StepPaths<Shape, Input, L>) => unknown

/** The states `to` enters with no callback: one with no required fields, or the one state it leaves, which it keeps as it is. */
type Bare<Shape extends StateShape, L> = {
  [N in keyof Shape & string]: Stays<L, N> extends true
    ? N
    : [RequiredFieldKeys<Shape[N]>] extends [never]
      ? N
      : never
}[keyof Shape & string]

/** The `with` payload an alternative of `choose` takes for target state `N`. */
type StateChoiceWith<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  N extends keyof Shape & string,
> =
  Stays<L, N> extends true
    ? [FieldKeys<Shape[N]>] extends [never]
      ? { readonly with?: never }
      : { readonly with?: Partial<Given<Shape, Input, N>> }
    : [FieldKeys<Shape[N]>] extends [never]
      ? { readonly with?: never }
      : [RequiredFieldKeys<Shape[N]>] extends [never]
        ? { readonly with?: Given<Shape, Input, N> }
        : { readonly with: Given<Shape, Input, N> }

/** One conditional alternative of `Machine.states` `choose`. */
type StateAlternative<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  N extends keyof Shape & string = keyof Shape & string,
> = N extends unknown
  ? {
      readonly when: ExprInput<Env<Shape, Input>, boolean | null>
      readonly to: Phase<StateOf<Shape>, N, StateValue<Shape, N>>
    } & StateChoiceWith<Shape, Input, L, N>
  : never

/** The fallback alternative of `Machine.states` `choose`. */
type StateOtherwise<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  N extends keyof Shape & string = keyof Shape & string,
> = N extends unknown
  ? {
      readonly otherwise: true
      readonly to: Phase<StateOf<Shape>, N, StateValue<Shape, N>>
    } & StateChoiceWith<Shape, Input, L, N>
  : never

/** Alternatives passed to `Machine.states` `choose`: conditions in order, and at most one `otherwise`, last. */
type StateAlternatives<Shape extends StateShape, Input, L extends keyof Shape & string> =
  | readonly [...ReadonlyArray<StateAlternative<Shape, Input, L>>, StateOtherwise<Shape, Input, L>]
  | ReadonlyArray<StateAlternative<Shape, Input, L>>

/** Refuses extra keys and child keys in one `choose` alternative's `with` payload. */
type RefusedChoice<Shape extends StateShape, Item> = Item extends {
  readonly to: infer Target
  readonly with: infer W
}
  ? 0 extends 1 & Target
    ? unknown
    : Target extends Phase<StateOf<Shape>, infer N extends keyof Shape & string, unknown>
      ? W extends undefined
        ? unknown
        : { readonly with: Refused<W, Shape[N]> }
      : unknown
  : unknown

type RefusedChoices<Shape extends StateShape, Alts extends ReadonlyArray<unknown>> = {
  readonly [K in keyof Alts]: RefusedChoice<Shape, Alts[K]>
}

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

type BuiltPhase<
  Shape extends StateShape,
  I extends Schema.Top,
  Internal extends boolean,
> = PhaseTransition<StateOf<Shape>, I['Type'], keyof Shape & string, ServicesOf<I>> &
  (Internal extends true ? InternalArm : unknown)

/** A transition leaving the states `L`, taking `input`: narrowed by `when`, built by `to` or `choose`. */
export interface Leaving<
  Shape extends StateShape,
  I extends Schema.Top,
  L extends keyof Shape & string,
  Internal extends boolean = false,
> {
  /** Mark this arm as internal (excluded from `Machine.messages`, `Machine.answers`, and client dispatch). */
  readonly internal: () => Leaving<Shape, I, L, true>
  /** The same, taken only where `holds` is true of the state left and the input; several are all asked. */
  readonly when: (
    holds: (
      paths: StepPaths<Shape, I['Type'], L>,
    ) => ExprInput<Env<Shape, I['Type']>, boolean | null>,
  ) => Leaving<Shape, I, L, Internal>
  /**
   * The transition into `target`. Two signatures, not an optional callback:
   * an optional callback's type holds `undefined`, and TypeScript then
   * reports a wrong key on the whole callback, not on the key.
   */
  readonly to: {
    <N extends Bare<Shape, L>>(
      target: Phase<StateOf<Shape>, N, StateValue<Shape, N>>,
    ): BuiltPhase<Shape, I, Internal>
    <Target extends Phase<StateOf<Shape>, keyof Shape & string, unknown>, R>(
      target: Target,
      entry: EntryFor<Shape, I['Type'], L, Target, R>,
    ): BuiltPhase<Shape, I, Internal>
  }
  /**
   * One transition with several outcomes: the first alternative whose `when`
   * holds is taken, with children of any entered state initialized at their
   * own starts. Without an `otherwise`, the message is refused when no
   * condition holds. Each alternative assigns the same targets in the same order.
   */
  readonly choose: <const Alts extends ReadonlyArray<unknown>>(
    alternatives: (
      paths: StepPaths<Shape, I['Type'], L>,
    ) => Alts & StateAlternatives<Shape, I['Type'], L> & RefusedChoices<Shape, Alts>,
  ) => BuiltPhase<Shape, I, Internal>
}

/** A state of the machine, as `from` and `to` take it. */
type AnyState<Shape extends StateShape> = Phase<StateOf<Shape>, keyof Shape & string, unknown>

type From<Shape extends StateShape, I extends Schema.Top, Internal extends boolean = false> = <
  const Refs extends readonly [AnyState<Shape>, ...ReadonlyArray<AnyState<Shape>>],
>(
  ...states: Refs
) => Leaving<Shape, I, Refs[number]['name'], Internal>

/** What a machine's `transitions` and `start` are handed. */
export interface StatesEnv<Shape extends StateShape> {
  readonly state: StateRefs<Shape>
  /** Transitions that take `input`. */
  readonly on: <I extends Schema.Top>(
    input: I,
  ) => {
    readonly from: From<Shape, I>
    /** Mark this transition as internal (excluded from wire Schemas and client dispatch). */
    readonly internal: () => { readonly from: From<Shape, I, true> }
  }
  /** Transitions that take no input. */
  readonly from: From<Shape, Schema.Struct<{}>>
}
