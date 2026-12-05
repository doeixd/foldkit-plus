/**
 * The types of a machine that declares its own states (`Machine.make({ states })`):
 * the states it is given, the value of each, the reference to each that its
 * callbacks are handed, and what a transition between them is built from.
 * `machineMakeStates.ts` builds them.
 */
import type { Option, Schema } from 'effect'
import type { EachLifted } from './machineEach.js'
import type { Lifted } from './machineMake.js'
import type { Phase, PhaseTransition } from './machinePhaseTypes.js'
import type { AnyTransition, lowerStates, Machine } from './machineTypes.js'
import type { ExprInput } from './ops/core.js'
import type { Path, PathAccessor, Read } from './path.js'
import type { NoSupplied, TransitionEnv } from './transitionShape.js'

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
 * What `to` takes besides the state it enters: the fields of that state
 * where it has any, or, for a transition that stays in its one state, the
 * fields it changes. A child is never given: it starts at its own start, and
 * only its own transitions change it.
 */
export type StateEntry<
  Shape extends StateShape,
  Input,
  L extends keyof Shape & string,
  N extends keyof Shape & string,
> =
  Stays<L, N> extends true
    ? [entry?: (paths: StepPaths<Shape, Input, L>) => Partial<Given<Shape, Input, N>>]
    : [FieldKeys<Shape[N]>] extends [never]
      ? []
      : [entry: (paths: StepPaths<Shape, Input, L>) => Given<Shape, Input, N>]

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
  /** The transition into `target`. */
  readonly to: <N extends keyof Shape & string>(
    target: Phase<StateOf<Shape>, N, StateValue<Shape, N>>,
    ...entry: StateEntry<Shape, I['Type'], L, N>
  ) => PhaseTransition<StateOf<Shape>, I['Type'], keyof Shape & string, ServicesOf<I>>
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

/** The transitions a member places in the parent: a child's, lifted to its place. */
type PlacedBy<State, M> =
  M extends EachPlace<Schema.Top, infer Row, infer K, infer T>
    ? EachLifted<State, K, Row[K & keyof Row], T>['transitions']
    : M extends AnyChild & {
          readonly transitions: infer T extends Readonly<Record<string, unknown>>
        }
      ? Lifted<State, T>['transitions']
      : never

/** Every child's transitions, lifted to where its state holds it in `State`; `unknown` where there is no child. */
export type PlacedTransitions<State, Spec extends StatesSpec> = UnionToIntersection<
  {
    [N in keyof Spec]: { [F in keyof Spec[N]]: PlacedBy<State, Spec[N][F]> }[keyof Spec[N]]
  }[keyof Spec]
>
