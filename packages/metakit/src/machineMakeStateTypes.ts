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

type AnyMachine = Machine<unknown, Readonly<Record<string, AnyTransition<unknown>>>>

/** What `Machine.make` hands the lowering of the states it is given. */
export interface StatesConfig {
  readonly states: States<StatesSpec>
  readonly start?: unknown
  readonly transitions?: (env: StatesEnv<StatesSpec>) => Readonly<Record<string, unknown>>
}

/**
 * A machine's states, as `Machine.states` gives them to `Machine.make`: each
 * state with its members, and the lowering that builds the machine from
 * them, so a page that never declares states loads none of it.
 */
export interface States<Spec extends StatesSpec> {
  readonly spec: Spec
  readonly [lowerStates]: (
    config: StatesConfig,
    make: (config: {
      readonly state: Schema.Top
      readonly start?: unknown
      readonly transitions: Readonly<Record<string, AnyTransition<unknown>>>
    }) => AnyMachine,
  ) => AnyMachine & { readonly states: StateRefs<StatesSpec> }
}

/** The value a member holds. */
export type MemberType<M> = M extends AnyEachPlace
  ? M['list']['Type']
  : M extends AnyChild
    ? M['stateSchema']['Type']
    : M extends Schema.Top
      ? M['Type']
      : never

/** The members of a state that are child machines, which only their own transitions write. */
export type ChildKeys<Fields> = {
  [F in keyof Fields]: Fields[F] extends AnyChild | AnyEachPlace ? F : never
}[keyof Fields]

/** The members of a state that are plain fields. */
export type FieldKeys<Fields> = Exclude<keyof Fields, ChildKeys<Fields>>

/** The value of the machine in the state `N`. */
export type StateValue<Spec extends StatesSpec, N extends keyof Spec> = {
  readonly [F in '_tag' | keyof Spec[N]]: F extends '_tag' ? N : MemberType<Spec[N][F]>
}

/** The machine's state: one of its states. */
export type StateOf<Spec extends StatesSpec> = {
  [N in keyof Spec & string]: StateValue<Spec, N>
}[keyof Spec & string]

/** What building the value of state `N` takes: its plain fields, and its children where their start is not wanted. */
export type StateFields<Spec extends StatesSpec, N extends keyof Spec> = {
  readonly [F in FieldKeys<Spec[N]>]: MemberType<Spec[N][F]>
} & {
  readonly [F in ChildKeys<Spec[N]>]?: MemberType<Spec[N][F]>
}

/**
 * The state `N`, named by this value and never by its text: a phase of the
 * machine for `from` and `to`, and, called, the machine's value in it, each
 * child at its own start unless given.
 */
export type StateRef<Spec extends StatesSpec, N extends keyof Spec & string> = Phase<
  StateOf<Spec>,
  N,
  StateValue<Spec, N>
> &
  ([FieldKeys<Spec[N]>] extends [never]
    ? (fields?: StateFields<Spec, N>) => StateValue<Spec, N>
    : (fields: StateFields<Spec, N>) => StateValue<Spec, N>)

/** One reference per state, keyed by its name. */
export type StateRefs<Spec extends StatesSpec> = {
  readonly [N in keyof Spec & string]: StateRef<Spec, N>
}

type Env<Spec extends StatesSpec, Input> = TransitionEnv<StateOf<Spec>, Input>

/**
 * What a transition's callbacks are handed: `state`, the machine in the
 * states it leaves (so a field those states hold is read by name), and its
 * `input`.
 */
export interface StepPaths<Spec extends StatesSpec, Input, L extends keyof Spec & string> {
  readonly state: PathAccessor<Env<Spec, Input>, StateValue<Spec, L>, true>
  readonly input: PathAccessor<Env<Spec, Input>, Input>
  readonly supplied: PathAccessor<Env<Spec, Input>, NoSupplied>
}

/** The plain fields of state `N`, each an expression of the step. */
type Given<Spec extends StatesSpec, Input, N extends keyof Spec> = {
  readonly [F in FieldKeys<Spec[N]>]: ExprInput<Env<Spec, Input>, Read<MemberType<Spec[N][F]>>>
}

type Stays<L, N> = [L] extends [N] ? ([N] extends [L] ? true : false) : false

/**
 * What `to` takes besides the state it enters: the fields of that state
 * where it has any, or, for a transition that stays in its one state, the
 * fields it changes. A child is never given: it starts at its own start, and
 * only its own transitions change it.
 */
export type StateEntry<
  Spec extends StatesSpec,
  Input,
  L extends keyof Spec & string,
  N extends keyof Spec & string,
> =
  Stays<L, N> extends true
    ? [entry?: (paths: StepPaths<Spec, Input, L>) => Partial<Given<Spec, Input, N>>]
    : [FieldKeys<Spec[N]>] extends [never]
      ? []
      : [entry: (paths: StepPaths<Spec, Input, L>) => Given<Spec, Input, N>]

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

/** A transition leaving the states `L`, taking `input`: narrowed by `when`, built by `to`. */
export interface Leaving<
  Spec extends StatesSpec,
  I extends Schema.Top,
  L extends keyof Spec & string,
> {
  /** The same, taken only where `holds` is true of the state left and the input; several are all asked. */
  readonly when: (
    holds: (
      paths: StepPaths<Spec, I['Type'], L>,
    ) => ExprInput<Env<Spec, I['Type']>, boolean | null>,
  ) => Leaving<Spec, I, L>
  /** The transition into `target`. */
  readonly to: <N extends keyof Spec & string>(
    target: Phase<StateOf<Spec>, N, StateValue<Spec, N>>,
    ...entry: StateEntry<Spec, I['Type'], L, N>
  ) => PhaseTransition<StateOf<Spec>, I['Type'], keyof Spec & string, ServicesOf<I>>
}

/** A state of the machine, as `from` and `to` take it. */
type AnyState<Spec extends StatesSpec> = Phase<StateOf<Spec>, keyof Spec & string, unknown>

type From<Spec extends StatesSpec, I extends Schema.Top> = <
  const Refs extends readonly [AnyState<Spec>, ...ReadonlyArray<AnyState<Spec>>],
>(
  ...states: Refs
) => Leaving<Spec, I, Refs[number]['name']>

/** What a machine's `transitions` and `start` are handed. */
export interface StatesEnv<Spec extends StatesSpec> {
  readonly state: StateRefs<Spec>
  /** Transitions that take `input`. */
  readonly on: <I extends Schema.Top>(input: I) => { readonly from: From<Spec, I> }
  /** Transitions that take no input. */
  readonly from: From<Spec, Schema.Struct<{}>>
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

/** Every child's transitions, lifted to where its state holds it; `unknown` where there is no child. */
export type PlacedTransitions<Spec extends StatesSpec> = UnionToIntersection<
  {
    [N in keyof Spec]: { [F in keyof Spec[N]]: PlacedBy<StateOf<Spec>, Spec[N][F]> }[keyof Spec[N]]
  }[keyof Spec]
>
