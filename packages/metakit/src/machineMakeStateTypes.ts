/**
 * The types of a machine that declares its own states (`Machine.make({ states })`):
 * the states it is given, the value of each, the reference to each that its
 * callbacks are handed, and what a transition between them is built from.
 * `machineMakeStates.ts` builds them.
 */
import type { Option, Schema } from 'effect'
import type { KeyedInput } from './machineEachInput.js'
import type { Phase, PhaseTransition } from './machinePhaseTypes.js'
import type {
  AnswerArm,
  AnyTransition,
  Arms,
  InputOf,
  InputServicesOf,
  lowerStates,
  Machine,
  Placement,
  SuppliedOf,
  TransitionEmit,
} from './machineTypes.js'
import type * as Expr from './expr.js'
import type { ExprInput } from './ops/core.js'
import type { Path, PathAccessor, Read } from './path.js'
import type { NoSupplied, Transition, TransitionEnv } from './transitionShape.js'

/** A machine placed over each row of a keyed list, as a member of a state: `Machine.each(Lines, Line)`. */
export interface EachPlace<
  List extends Schema.Top,
  Row,
  K extends string,
  Transitions extends Readonly<Record<string, unknown>>,
> extends AnyEachPlace {
  readonly list: List
  readonly child: Machine<Row, Transitions>
  readonly _key?: () => K
}

/** Any member placed by `Machine.each`, as a state's members are read. */
export interface AnyEachPlace {
  readonly _tag: 'EachPlace'
  readonly list: Schema.Top
  readonly child: object
  /** The list of no rows, where the state holding it is entered. */
  readonly empty: unknown
  /**
   * The child's transitions placed over the rows at `at`, held by the
   * member, so a machine that holds no list loads no row placement.
   */
  readonly placeAt: (
    at: Path<unknown, never>,
    state: Option.Option<string>,
  ) => Readonly<Record<string, unknown>>
}

/** A machine as a member of a state, which the parent reads as a value of its state. */
interface AnyChild {
  readonly stateSchema: { readonly Type: unknown }
  readonly transitions: object
  readonly start: unknown
}

/** What a state may hold: a field's Schema, a child machine, or a machine placed over a keyed list. */
export type Member = Schema.Top | AnyChild | AnyEachPlace

/** Each state by its name, with the members it holds. */
export type StatesSpec = Readonly<Record<string, Readonly<Record<string, Member>>>>

/**
 * A child member as the machine's own types read it: the value the child
 * holds, never the child machine's type. A machine's state and its
 * transitions are typed by its shape, so the type of a tree grows with its
 * states and an exported deep machine's declaration prints.
 */
export interface ChildValue<V> {
  readonly childValue: V
}

/** Each state by its name, with its plain fields' Schemas and the value of each child. */
export type StateShape = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * A member as the shape holds it: a child as its value (a machine's state,
 * or the keyed list an `each` placement holds), a field as its Schema.
 */
export type ShapeMember<M> = M extends AnyEachPlace
  ? ChildValue<M['list']['Type']>
  : M extends AnyChild
    ? ChildValue<M['stateSchema']['Type']>
    : M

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
    make: (config: {
      readonly state: Schema.Top
      readonly start?: unknown
      readonly transitions: Readonly<Record<string, AnyTransition<unknown>>>
    }) => AnyMachine,
  ) => AnyMachine & { readonly states: StateRefs<StateShape> }
}

/** The value a member of a shape holds. */
export type MemberType<M> =
  M extends ChildValue<unknown> ? M['childValue'] : M extends Schema.Top ? M['Type'] : never

/** The members of a state that are child machines, which only their own transitions write. */
export type ChildKeys<Fields> = {
  [F in keyof Fields]: Fields[F] extends ChildValue<unknown> ? F : never
}[keyof Fields]

/** The members of a state that are plain fields. */
export type FieldKeys<Fields> = Exclude<keyof Fields, ChildKeys<Fields>>

/** The value of the machine in the state `N`. */
export type StateValue<Shape extends StateShape, N extends keyof Shape> = {
  readonly [F in '_tag' | keyof Shape[N]]: F extends '_tag' ? N : MemberType<Shape[N][F]>
}

/** The machine's state: one of its states. */
export type StateOf<Shape extends StateShape> = {
  [N in keyof Shape & string]: StateValue<Shape, N>
}[keyof Shape & string]

/** What building the value of state `N` takes: its plain fields, and its children where their start is not wanted. */
export type StateFields<Shape extends StateShape, N extends keyof Shape> = {
  readonly [F in FieldKeys<Shape[N]>]: MemberType<Shape[N][F]>
} & {
  readonly [F in ChildKeys<Shape[N]>]?: MemberType<Shape[N][F]>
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

/**
 * The state `N`, named by this value and never by its text: a phase of the
 * machine for `from` and `to`, and, called, the machine's value in it, each
 * child at its own start unless given.
 */
export type StateRef<Shape extends StateShape, N extends keyof Shape & string> = Phase<
  StateOf<Shape>,
  N,
  StateValue<Shape, N>
> &
  ([FieldKeys<Shape[N]>] extends [never]
    ? (fields?: StateFields<Shape, N>) => StateValue<Shape, N>
    : (fields: StateFields<Shape, N>) => StateValue<Shape, N>)

/** One reference per state, keyed by its name. */
export type StateRefs<Shape extends StateShape> = {
  readonly [N in keyof Shape & string]: StateRef<Shape, N>
}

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
  readonly [F in FieldKeys<Shape[N]>]: ExprInput<Env<Shape, Input>, Read<MemberType<Shape[N][F]>>>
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

/** The states `to` enters with no callback: one with no fields, or the one state it leaves, which it keeps as it is. */
type Bare<Shape extends StateShape, L> = {
  [N in keyof Shape & string]: Stays<L, N> extends true
    ? N
    : [FieldKeys<Shape[N]>] extends [never]
      ? N
      : never
}[keyof Shape & string]

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

/** A transition leaving the states `L`, taking `input`: narrowed by `when`, built by `to`. */
export interface Leaving<
  Shape extends StateShape,
  I extends Schema.Top,
  L extends keyof Shape & string,
> {
  /** The same, taken only where `holds` is true of the state left and the input; several are all asked. */
  readonly when: (
    holds: (
      paths: StepPaths<Shape, I['Type'], L>,
    ) => ExprInput<Env<Shape, I['Type']>, boolean | null>,
  ) => Leaving<Shape, I, L>
  /**
   * The transition into `target`. Two signatures, not an optional callback:
   * an optional callback's type holds `undefined`, and TypeScript then
   * reports a wrong key on the whole callback, not on the key.
   */
  readonly to: {
    <N extends Bare<Shape, L>>(
      target: Phase<StateOf<Shape>, N, StateValue<Shape, N>>,
    ): PhaseTransition<StateOf<Shape>, I['Type'], keyof Shape & string, ServicesOf<I>>
    <Target extends Phase<StateOf<Shape>, keyof Shape & string, unknown>, R>(
      target: Target,
      entry: EntryFor<Shape, I['Type'], L, Target, R>,
    ): PhaseTransition<StateOf<Shape>, I['Type'], keyof Shape & string, ServicesOf<I>>
  }
}

/** A state of the machine, as `from` and `to` take it. */
type AnyState<Shape extends StateShape> = Phase<StateOf<Shape>, keyof Shape & string, unknown>

type From<Shape extends StateShape, I extends Schema.Top> = <
  const Refs extends readonly [AnyState<Shape>, ...ReadonlyArray<AnyState<Shape>>],
>(
  ...states: Refs
) => Leaving<Shape, I, Refs[number]['name']>

/** What a machine's `transitions` and `start` are handed. */
export interface StatesEnv<Shape extends StateShape> {
  readonly state: StateRefs<Shape>
  /** Transitions that take `input`. */
  readonly on: <I extends Schema.Top>(input: I) => { readonly from: From<Shape, I> }
  /** Transitions that take no input. */
  readonly from: From<Shape, Schema.Struct<{}>>
}

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never

/**
 * How a machine that declares its states holds an arm: built by `from` (a
 * phase transition), lifted from a child (placed), or given as it is.
 */
export type ArmKind = 'phase' | 'placed' | 'given'

/** Who may send an arm: `'client'` (decoded by `Machine.messages`) or `'answer'` (decoded by `Machine.answers` for the runner alone). */
export type ArmOrigin = 'client' | 'answer'

/**
 * What the type of an arm of a machine that declares its states records,
 * its state left out: the machine's type names its state once, and each arm
 * is typed from this over it, so a declaration grows with the machine's
 * states and transitions, not with their product.
 */
export interface ArmSpec<
  Input,
  Emit,
  Supplied,
  Services,
  Kind extends ArmKind,
  Origin extends ArmOrigin = 'client',
> {
  readonly input: Input
  readonly emit: Emit
  readonly supplied: Supplied
  readonly services: Services
  readonly kind: Kind
  readonly origin: Origin
}

type AnyArmSpec = ArmSpec<unknown, unknown, unknown, unknown, ArmKind, ArmOrigin>

/** The spec of the transition `T`, held as `Kind`, its input `Input`, and its origin `Origin`. */
type SpecOf<
  T,
  Kind extends ArmKind,
  Input = InputOf<T>,
  Origin extends ArmOrigin = T extends AnswerArm ? 'answer' : 'client',
> = ArmSpec<Input, TransitionEmit<T>, SuppliedOf<T>, InputServicesOf<T>, Kind, Origin>

/** The arm a spec describes, over the machine's `State`, named `K`. */
export type ArmFrom<State, Names extends string, S, K extends string> = (S extends ArmSpec<
  infer I,
  infer E,
  infer Sup,
  infer R,
  infer Kind,
  infer Origin
>
  ? (Kind extends 'phase'
      ? PhaseTransition<State, I, Names, R>
      : Kind extends 'placed'
        ? Transition<State, I, E, Sup, R> & { readonly place: Placement }
        : Transition<State, I, E, Sup, R>) &
      (Origin extends 'answer' ? AnswerArm : unknown)
  : never) & { readonly name: K }

/**
 * A machine that declares its states, as `Machine.make({ states })` types
 * it: its state and its states' references from `Shape`, and each arm from
 * its spec over that state.
 */
export interface StatesMachine<
  Shape extends StateShape,
  Specs extends Readonly<Record<string, AnyArmSpec>>,
> extends Machine<
  StateOf<Shape>,
  {
    readonly [K in keyof Specs & string]: ArmFrom<StateOf<Shape>, keyof Shape & string, Specs[K], K>
  }
> {
  readonly states: StateRefs<Shape>
  /** The arms' specs, which a parent placing this machine reads without comparing its arms. */
  readonly _specs?: () => Specs
}

/** The specs of a machine's own transitions, marking those in `AnswerTags` as `'answer'`. */
export type OwnSpecs<Own, AnswerTags extends string = never> = {
  readonly [K in keyof Own & string]: ArmSpec<
    InputOf<Own[K]>,
    TransitionEmit<Own[K]>,
    SuppliedOf<Own[K]>,
    InputServicesOf<Own[K]>,
    Own[K] extends { readonly phaseEdges: unknown } ? 'phase' : 'given',
    K extends AnswerTags ? 'answer' : 'client'
  >
}

/** The specs of the transitions a member places in the parent: a child's, lifted to its place, an each child's taking the row's key. */
type PlacedBy<M> =
  M extends EachPlace<Schema.Top, infer Row, infer K, infer T>
    ? {
        readonly [Tag in keyof T & string]: SpecOf<
          T[Tag],
          'placed',
          KeyedInput<T[Tag], InputOf<T[Tag]>, K, Row[K & keyof Row]>
        >
      }
    : // A child that declares its states hands its specs on, read once where it was made.
      M extends { readonly _specs?: () => infer Child extends Readonly<Record<string, unknown>> }
      ? { readonly [Tag in keyof Child & string]: Placed<Child[Tag]> }
      : M extends AnyChild & {
            readonly transitions: infer T extends Readonly<Record<string, unknown>>
          }
        ? { readonly [Tag in keyof T & string]: SpecOf<T[Tag], 'placed'> }
        : never

/** A child's arm spec as its parent holds it: lifted, preserving its client/answer origin. */
type Placed<S> =
  S extends ArmSpec<infer I, infer E, infer Sup, infer R, ArmKind, infer Origin>
    ? ArmSpec<I, E, Sup, R, 'placed', Origin>
    : never

/** The specs of every child's transitions, lifted to where its state holds it; `unknown` where there is no child. */
export type PlacedSpecs<Spec extends StatesSpec> = UnionToIntersection<
  {
    [N in keyof Spec]: { [F in keyof Spec[N]]: PlacedBy<Spec[N][F]> }[keyof Spec[N]]
  }[keyof Spec]
>
