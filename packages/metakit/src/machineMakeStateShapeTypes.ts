/**
 * The shape and arm-spec types of a machine that declares its own states
 * (`Machine.make({ states })`): members, state values, references, and lifted
 * arm specs. `machineMakeStateTypes.ts` adds the transition and answer builders.
 */
import type { Option, Schema } from 'effect'
import type { KeyedInput } from './machineEachInput.js'
import type { Phase, PhaseTransition } from './machinePhaseTypes.js'
import type {
  AnswerArm,
  InputOf,
  InputServicesOf,
  InternalArm,
  Machine,
  Placement,
  SuppliedOf,
  TransitionEmit,
} from './machineTypes.js'
import type { Path } from './path.js'
import type { Transition } from './transitionShape.js'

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

/** An optional plain field as the machine's own types read it, detected once on `Machine.states`. */
export interface OptionalField<V> {
  readonly optionalValue: V
}

/** Each state by its name, with its plain fields' Schemas and the value of each child. */
export type StateShape = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * A member as the shape holds it: a child as its value (a machine's state,
 * or the keyed list an `each` placement holds), an optional field as
 * `OptionalField`, a required field as its Schema.
 */
export type ShapeMember<M> = M extends AnyEachPlace
  ? ChildValue<M['list']['Type']>
  : M extends AnyChild
    ? ChildValue<M['stateSchema']['Type']>
    : M extends { readonly '~type.optionality': 'optional'; readonly Type: infer V }
      ? OptionalField<V>
      : M

/** The value a member of a shape holds. */
export type MemberType<M> =
  M extends ChildValue<unknown>
    ? M['childValue']
    : M extends OptionalField<unknown>
      ? M['optionalValue']
      : M extends Schema.Top
        ? M['Type']
        : never

/** The members of a state that are child machines, which only their own transitions write. */
export type ChildKeys<Fields> = {
  [F in keyof Fields]: Fields[F] extends ChildValue<unknown> ? F : never
}[keyof Fields]

/** The members of a state that are plain fields. */
export type FieldKeys<Fields> = Exclude<keyof Fields, ChildKeys<Fields>>

/** The plain fields of a state that are declared with `Schema.optionalKey`. */
export type OptionalFieldKeys<Fields> = {
  [F in keyof Fields]: Fields[F] extends OptionalField<unknown> ? F : never
}[keyof Fields]

/** The plain fields of a state that are required. */
export type RequiredFieldKeys<Fields> = {
  [F in keyof Fields]: Fields[F] extends ChildValue<unknown> | OptionalField<unknown> ? never : F
}[keyof Fields]

/** The value of the machine in the state `N`. */
export type StateValue<Shape extends StateShape, N extends keyof Shape> = [
  OptionalFieldKeys<Shape[N]>,
] extends [never]
  ? {
      readonly [F in '_tag' | keyof Shape[N]]: F extends '_tag' ? N : MemberType<Shape[N][F]>
    }
  : {
      readonly [
        F in '_tag' | Exclude<keyof Shape[N], OptionalFieldKeys<Shape[N]>>
      ]: F extends '_tag' ? N : MemberType<Shape[N][F]>
    } & {
      readonly [F in OptionalFieldKeys<Shape[N]>]?: MemberType<Shape[N][F]>
    }

/** The machine's state: one of its states. */
export type StateOf<Shape extends StateShape> = {
  [N in keyof Shape & string]: StateValue<Shape, N>
}[keyof Shape & string]

/** What building the value of state `N` takes: its required plain fields, and its optional fields and children. */
export type StateFields<Shape extends StateShape, N extends keyof Shape> = {
  readonly [F in RequiredFieldKeys<Shape[N]>]: MemberType<Shape[N][F]>
} & {
  readonly [F in Exclude<keyof Shape[N], RequiredFieldKeys<Shape[N]>>]?: MemberType<Shape[N][F]>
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
  ([RequiredFieldKeys<Shape[N]>] extends [never]
    ? (fields?: StateFields<Shape, N>) => StateValue<Shape, N>
    : (fields: StateFields<Shape, N>) => StateValue<Shape, N>)

/** One reference per state, keyed by its name. */
export type StateRefs<Shape extends StateShape> = {
  readonly [N in keyof Shape & string]: StateRef<Shape, N>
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

/** Who may send an arm: `'client'` (decoded by `Machine.messages`), `'answer'` (decoded by `Machine.answers` for the runner alone), or `'internal'` (excluded from both). */
export type ArmOrigin = 'client' | 'answer' | 'internal'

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
  Origin extends ArmOrigin = T extends AnswerArm
    ? 'answer'
    : T extends InternalArm
      ? 'internal'
      : 'client',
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
      (Origin extends 'answer' ? AnswerArm : Origin extends 'internal' ? InternalArm : unknown)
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

/** The specs of a machine's own transitions, marking those in `AnswerTags` as `'answer'` and `InternalArm`s as `'internal'`. */
export type OwnSpecs<Own, AnswerTags extends string = never> = {
  readonly [K in keyof Own & string]: ArmSpec<
    InputOf<Own[K]>,
    TransitionEmit<Own[K]>,
    SuppliedOf<Own[K]>,
    InputServicesOf<Own[K]>,
    Own[K] extends { readonly phaseEdges: unknown } ? 'phase' : 'given',
    K extends AnswerTags ? 'answer' : Own[K] extends InternalArm ? 'internal' : 'client'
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
