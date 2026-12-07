/**
 * Building a machine (`Machine.make`, `lift`, `lazyChild`, `compose`,
 * `attach`), apart from the readers the `Machine` namespace also groups
 * (`dispatch`, `update`, `intent`, `affordances`, the phase diagram,
 * `stepObserved`), so building one reaches no reader. `machine.ts` groups
 * both.
 */
import { Option, Pipeable, Schema } from 'effect'
import * as Node from './node.js'
import {
  armOf,
  armsOf,
  lowerStates,
  placed,
  placementOf,
  preserveAnswer,
  withStateSchema,
  type AnswerArm,
  type AnyTransition,
  type Arms,
  type InputOf,
  type InputServicesOf,
  type Machine,
  type Placement,
  type SuppliedOf,
  type TransitionEmit,
} from './machineTypes.js'
import type {
  OwnSpecs,
  AnswersEnv,
  AnswerTagsOf,
  PlacedSpecs,
  StateAnswers,
  StateOf,
  States,
  StatesMachine,
  StatesConfig,
  StatesEnv,
  StateShape,
  StatesSpec,
} from './machineMakeStateTypes.js'
import { checkedState } from './machineStart.js'
import * as Path from './path.js'
import { assertLiftablePath, lift as liftTransition } from './transitionLift.js'
import type * as Transition from './transitionShape.js'
import { impossibleInState } from './variantWrite.js'

const MACHINE_LIFT = /*#__PURE__*/ Symbol.for('metakit/Machine.lift') // Bundle can lift machines from both copies without importing the runtime. The same key resolves to a separate method slot on each copy's prototype.

const machineProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: { readonly transitions: Readonly<Record<string, unknown>> }) {
    return {
      _id: 'metakit/Machine',
      transitions: Object.keys(this.transitions),
    }
  },
  toString(this: { readonly transitions: Readonly<Record<string, unknown>> }) {
    return `Machine(${Object.keys(this.transitions).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly transitions: Readonly<Record<string, unknown>>
  }) {
    return `Machine(${Object.keys(this.transitions).join(', ')})`
  },
  [MACHINE_LIFT](
    this: Machine<unknown, Readonly<Record<string, unknown>>>,
    segments: ReadonlyArray<string>,
  ) {
    return lift(Path.make(segments), this)
  },
}))()

/**
 * Build a machine from named states (`Machine.states({ … })`); children live
 * only while the machine is in their state.
 */
export function make<
  Shape extends StateShape,
  Spec extends StatesSpec,
  Own extends Readonly<Record<string, AnyTransition<StateOf<Shape>>>> = {},
  const Answers extends ReadonlyArray<StateAnswers<StateOf<Shape>, keyof Shape & string, string>> =
    readonly [],
>(config: {
  readonly states: States<Shape, Spec>
  // `NoInfer` around each parameter, not inside the types it holds, so no type a reader sees names it.
  readonly start?: NoInfer<StateOf<Shape> | ((env: StatesEnv<Shape>) => StateOf<Shape>)>
  readonly transitions?: (env: NoInfer<StatesEnv<Shape>>) => Own
  /** Declare which transitions answer work running in each state (`state.<Name>.answers(transitions.<Arm>, ...)`). */
  readonly answers?: (env: NoInfer<AnswersEnv<Shape, Own>>) => Answers
}): StatesMachine<
  Shape,
  // Inline, with no alias, so a declaration prints each arm's spec and not what it was read from.
  {
    readonly [
      K in keyof (OwnSpecs<Own, AnswerTagsOf<Answers>> & PlacedSpecs<Spec>) & string
    ]: (OwnSpecs<Own, AnswerTagsOf<Answers>> & PlacedSpecs<Spec>)[K]
  }
>
/**
 * Construct a declarative state machine from a `Schema` and a map of
 * `Transition`s. Its `transitions` are arms: copies named by their keys, so
 * one transition given under two keys gives two arms. An optional `start` is
 * one state, checked against `state` here (a rejected one throws, naming the
 * failing field); readers that need somewhere to begin use it.
 */
export function make<
  S extends Schema.Top,
  Given extends Readonly<Record<string, AnyTransition<S['Type']>>>,
>(config: {
  readonly state: S
  readonly start?: S['Type']
  readonly transitions: Given
}): Machine<S['Type'], Arms<Given>>
export function make(
  config:
    | {
        readonly state: Schema.Top
        readonly start?: unknown
        readonly transitions: Readonly<Record<string, AnyTransition<unknown>>>
      }
    | StatesConfig,
): Machine<unknown, Readonly<Record<string, unknown>>> {
  // The states carry their own lowering, so a machine of a given state imports none of it.
  return 'states' in config ? config.states[lowerStates](config, makeOver) : makeOver(config)
}

const isPrefix = (prefix: ReadonlyArray<string>, path: ReadonlyArray<string>): boolean =>
  prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment)

interface ArmShape {
  readonly when?: { readonly node: Node.Node }
  readonly writes?: ReadonlyArray<WriteEquationLike>
}

/** Whether `arm` can run in `placeState`; false when its guard proves another state. */
const mayRunInState = (arm: ArmShape, placeState: Option.Option<string>): boolean =>
  Option.match(placeState, {
    onNone: () => true,
    onSome: stateName => arm.when === undefined || !impossibleInState(arm.when.node, stateName),
  })

const containsOpaque = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => true,
    Call: ({ args }) => args.some(containsOpaque),
    If: ({ cond, then, otherwise }) =>
      containsOpaque(cond) || containsOpaque(then) || containsOpaque(otherwise),
    Match: ({ on, cases, otherwise }) =>
      containsOpaque(on) ||
      cases.some(([, arm]) => containsOpaque(arm)) ||
      Option.exists(otherwise, containsOpaque),
    Rows: rows =>
      containsOpaque(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(containsOpaque),
  })

/**
 * One writer per part: refuse overlapping child placements and any write
 * inside a placed child's part (below its path, opaque ancestor write, or
 * row-mutating write on `Machine.each`), unless by that child or in a disjoint state.
 */
const oneWriter = (arms: Readonly<Record<string, object>>): void => {
  const places = Object.values(arms).flatMap(arm => Option.toArray(placementOf(arm)))
  for (const [tag, arm] of Object.entries(arms)) {
    const own = placementOf(arm)
    if (Option.isSome(own)) {
      const mine = own.value
      const conflict = places.find(
        place =>
          (place.machine !== mine.machine || !sameAt(place.at, mine.at)) &&
          (isPrefix(place.at, mine.at) || isPrefix(mine.at, place.at)) &&
          (Option.isNone(mine.state) ||
            Option.isNone(place.state) ||
            mine.state.value === place.state.value),
      )
      if (conflict !== undefined) {
        const where = Option.match(conflict.state, {
          onNone: () => '',
          onSome: state => ` of state ${state}`,
        })
        throw new Error(
          `[metakit] Machine.make: transition "${tag}" places a second child at "${Path.format(mine.at)}", overlapping the child "${Path.format(conflict.at)}"${where}; one part has one writer`,
        )
      }
    }
    const shape = arm as ArmShape
    const writes = shape.writes ?? []
    for (const write of writes) {
      const inside = places.find(place => {
        if (
          Option.exists(own, mine => mine.machine === place.machine && sameAt(mine.at, place.at)) ||
          !mayRunInState(shape, place.state)
        ) {
          return false
        }
        if (
          write.target.length < place.at.length &&
          isPrefix(write.target, place.at) &&
          containsOpaque(write.value.node)
        ) {
          return true
        }
        return (
          isPrefix(place.at, write.target) &&
          (write.target.length > place.at.length || (place.each && patchesRows(write.value.node)))
        )
      })
      if (inside !== undefined) {
        const where = Option.match(inside.state, {
          onNone: () => '',
          onSome: state => ` of state ${state}`,
        })
        throw new Error(
          `[metakit] Machine.make: transition "${tag}" writes "${Path.format(write.target)}", inside the child "${Path.format(inside.at)}"${where}, which only that child's own transitions write; run the child's transition instead`,
        )
      }
    }
  }
}

interface WriteEquationLike {
  readonly target: ReadonlyArray<string>
  readonly value: { readonly node: Node.Node }
}

const sameAt = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && isPrefix(left, right)

/** Whether a written list's value mutates rows' fields (patch, setAt, opaque), even under branches. */
const patchesRows = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => true,
    Rows: rows => rows.fold.id === 'patch' || patchesRows(Node.rowsSource(rows.over)),
    Call: ({ op, args }) => (!Node.isForeign(op) && op.id === 'arr.with') || args.some(patchesRows),
    If: ({ then, otherwise }) => patchesRows(then) || patchesRows(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => patchesRows(arm)) || Option.exists(otherwise, patchesRows),
  })

const makeOver = <
  S extends Schema.Top,
  Given extends Readonly<Record<string, AnyTransition<S['Type']>>>,
>(config: {
  readonly state: S
  readonly start?: S['Type']
  readonly transitions: Given
}): Machine<S['Type'], Arms<Given>> => {
  type State = S['Type']
  type Transitions = Arms<Given>
  const stateSchema = config.state as Schema.Codec<State, unknown, unknown, unknown>
  const bound = Object.fromEntries(
    Object.entries(config.transitions).map(([tag, arm]) => [
      tag,
      withStateSchema(arm, stateSchema),
    ]),
  ) as Given
  const arms = armsOf(bound)
  oneWriter(arms)
  const start = Option.map(Option.fromUndefinedOr(config.start), value =>
    checkedState(stateSchema, value as State, 'Machine.make start'),
  )

  return Object.assign(Object.create(machineProto) as Machine<State, Transitions>, {
    stateSchema,
    start,
    transitions: arms,
  })
}

/** A child Machine's transitions, each lifted to run inside `Outer` (`Machine.lift`) and named by its tag. */
export interface Lifted<Outer, Transitions extends Readonly<Record<string, unknown>>> {
  readonly transitions: {
    readonly [K in keyof Transitions & string]: Transition.Transition<
      Outer,
      InputOf<Transitions[K]>,
      TransitionEmit<Transitions[K]>,
      SuppliedOf<Transitions[K]>,
      InputServicesOf<Transitions[K]>
    > & { readonly name: K; readonly place: Placement } & (Transitions[K] extends AnswerArm
        ? AnswerArm
        : unknown)
  }
}

/**
 * Lift every transition of a child `machine` along `path`, as `Transition.lift`
 * does one: each reads and writes under `path`, and is refused where the
 * state holds no child there, so `path` may lead to a nullable or optional
 * field. Give the result to `Machine.compose`.
 */
export const lift = <Outer, Child, Transitions extends Readonly<Record<string, unknown>>>(
  path: Path.Path<Outer, Child | null | undefined>,
  machine: Machine<Child, Transitions>,
): Lifted<Outer, Transitions> => {
  assertLiftablePath(path)
  return {
    transitions: Object.fromEntries(
      Object.entries(machine.transitions).map(([tag, transition]) => {
        const lifted = armOf(
          placed(
            liftTransition(
              path,
              transition as Transition.Transition<Child, unknown, unknown, unknown>,
            ),
            {
              at: path.segments,
              state: Option.none(),
              machine: machine as Machine<unknown, Readonly<Record<string, unknown>>>,
              tag,
              each: false,
              key: Option.none(),
            },
          ),
          tag,
        )
        return [tag, preserveAnswer(transition, lifted)]
      }),
    ) as Lifted<Outer, Transitions>['transitions'],
  }
}

type Parts<State> = Readonly<
  Record<string, { readonly transitions: Readonly<Record<string, AnyTransition<State>>> }>
>

type TagsOf<Children extends Parts<never>, Name> = Name extends keyof Children & string
  ? `${Name}${keyof Children[Name]['transitions'] & string}`
  : never

/** The tags two transitions of a composition would share; `never` where each is its own. */
export type SharedTags<Own, Children extends Parts<never>> =
  | (keyof Own & TagsOf<Children, keyof Children>)
  | {
      [Name in keyof Children]: TagsOf<Children, Name> &
        TagsOf<Children, Exclude<keyof Children, Name>>
    }[keyof Children]

/** The transitions of a composition: its own, and each child's under its name then the child's tag. */
export type Composed<Own, Children extends Parts<never>> = Own & {
  readonly [
    Named in {
      [Name in keyof Children & string]: {
        [Tag in keyof Children[Name]['transitions'] & string]: {
          readonly tag: `${Name}${Tag}`
          readonly transition: Children[Name]['transitions'][Tag]
        }
      }[keyof Children[Name]['transitions'] & string]
    }[keyof Children & string] as Named['tag']
  ]: Named['transition']
}

/**
 * One Machine over `state` from its own `transitions` and those of
 * `children`: lifted child Machines (`Machine.lift`) or Machines over the same
 * state. A child's transition is named by the child's key followed by its own
 * tag (`Left` and `Added` make `LeftAdded`; the key `''` keeps the tag), so
 * one child Machine lifted at two paths gives two sets of Messages. Two
 * transitions that would share a tag do not compile, and throw.
 */
/** Structural machine shape accepted as a lazy child (covariant in its transitions). */
export interface LazyMachineLike<State> {
  readonly transitions: Readonly<Record<string, AnyTransition<State>>>
}

/** A child machine whose code loads on demand. */
export interface LazyChild<State, M extends LazyMachineLike<State> = LazyMachineLike<State>> {
  readonly _tag: 'LazyChild'
  readonly prefix: string
  readonly isLoaded: () => boolean
  readonly current: () => Option.Option<M>
  readonly resolve: () => Promise<M>
}

/**
 * Wrap a dynamic import of a child machine so callers can check `isLoaded()`,
 * read `current()`, or await `resolve()` (deduplicating concurrent loads and
 * clearing in-flight state on failure so a retry can succeed).
 */
export const lazyChild = <State, M extends LazyMachineLike<State>>(
  prefix: string,
  loader: () => Promise<M | { readonly default: M }>,
): LazyChild<State, M> => {
  let loaded: Option.Option<M> = Option.none()
  let inflight: Promise<M> | undefined
  const resolve = (): Promise<M> => {
    if (Option.isSome(loaded)) return Promise.resolve(loaded.value)
    if (inflight !== undefined) return inflight
    inflight = Promise.resolve()
      .then(loader)
      .then(
        mod => {
          const machine = 'default' in mod ? mod.default : mod
          loaded = Option.some(machine)
          inflight = undefined
          return machine
        },
        err => {
          inflight = undefined
          throw err
        },
      )
    return inflight
  }
  return {
    _tag: 'LazyChild',
    prefix,
    isLoaded: () => Option.isSome(loaded),
    current: () => loaded,
    resolve,
  }
}

type LazyChildResult<Loader> = Loader extends () => Promise<infer Mod>
  ? Mod extends { readonly default: infer M }
    ? M
    : Mod
  : never

export const compose = <
  S extends Schema.Top,
  Own extends Readonly<Record<string, AnyTransition<S['Type']>>>,
  Children extends Parts<S['Type']> = {},
  Lazy extends Readonly<
    Record<
      string,
      () => Promise<LazyMachineLike<S['Type']> | { readonly default: LazyMachineLike<S['Type']> }>
    >
  > = Readonly<Record<string, never>>,
>(
  config: {
    readonly state: S
    readonly start?: S['Type']
    readonly transitions: Own
    readonly children?: Children | undefined
    readonly lazyChildren?: Lazy | undefined
  } & ([SharedTags<Own, Children>] extends [never]
    ? unknown
    : { readonly 'Machine.compose: two transitions share this tag': SharedTags<Own, Children> }),
): Machine<S['Type'], Arms<Composed<Own, Children>>> & {
  readonly lazyChildren: {
    readonly [K in keyof Lazy & string]: LazyChild<
      S['Type'],
      Extract<LazyChildResult<Lazy[K]>, LazyMachineLike<S['Type']>>
    >
  }
} => {
  const from = new Map<string, string>()
  const transitions = new Map<string, AnyTransition<S['Type']>>()
  const add = (tag: string, transition: AnyTransition<S['Type']>, source: string): void => {
    const first = from.get(tag)
    if (first !== undefined) {
      throw new Error(
        `[metakit] Machine.compose: ${first} and ${source} both name a transition "${tag}"`,
      )
    }
    from.set(tag, source)
    transitions.set(tag, transition)
  }
  const children = config.children ?? ({} as Children)
  for (const [tag, transition] of Object.entries(config.transitions)) {
    add(tag, transition, 'the transitions')
  }
  for (const [name, child] of Object.entries(children)) {
    for (const [tag, transition] of Object.entries(child.transitions)) {
      add(`${name}${tag}`, transition, `the child "${name}"`)
    }
  }
  const lazyMap: Record<string, LazyChild<S['Type']>> = {}
  if (config.lazyChildren !== undefined) {
    for (const [name, loader] of Object.entries(config.lazyChildren)) {
      if (Object.hasOwn(children, name)) {
        throw new Error(
          `[metakit] Machine.compose: child prefix "${name}" is declared in both children and lazyChildren`,
        )
      }
      lazyMap[name] = lazyChild(name, loader)
    }
  }
  const base = make({
    state: config.state,
    ...(config.start === undefined ? {} : { start: config.start }),
    transitions: Object.fromEntries(transitions) as Composed<Own, Children>,
  })
  return Object.assign(base, {
    lazyChildren: lazyMap as {
      readonly [K in keyof Lazy & string]: LazyChild<
        S['Type'],
        Extract<LazyChildResult<Lazy[K]>, LazyMachineLike<S['Type']>>
      >
    },
  })
}

/**
 * Return a new `Machine` with a resolved lifted child merged under `prefix`
 * (so `Machine.dispatch`, `Machine.update` and `affordances` handle `${prefix}${tag}`
 * directly without mutating the original machine).
 */
export const attach = <
  State,
  Own extends Readonly<Record<string, AnyTransition<State>>>,
  Prefix extends string,
  Child extends LazyMachineLike<State>,
  M extends Machine<State, Own> = Machine<State, Own>,
>(
  machine: M & Machine<State, Own>,
  prefix: Prefix,
  child: Child,
): Machine<
  State,
  Own &
    Arms<{
      readonly [
        K in keyof Child['transitions'] & string as `${Prefix}${K}`
      ]: Child['transitions'][K]
    }>
> &
  Pick<M, Extract<keyof M, 'lazyChildren' | 'states'>> => {
  const merged: Record<string, AnyTransition<State>> = { ...machine.transitions }
  for (const [tag, transition] of Object.entries(child.transitions)) {
    const full = `${prefix}${tag}`
    if (Object.hasOwn(merged, full)) {
      throw new Error(
        `[metakit] Machine.attach: transition "${full}" is already registered on the machine`,
      )
    }
    merged[full] = transition
  }
  const next = make({
    state: machine.stateSchema,
    ...Option.match(machine.start, { onNone: () => ({}), onSome: start => ({ start }) }),
    transitions: merged,
  })
  const extras: Record<PropertyKey, unknown> = {}
  if ('lazyChildren' in machine) extras['lazyChildren'] = machine.lazyChildren
  if ('states' in machine) extras['states'] = machine.states
  // Each of `Own` is already named by its key, so `Arms` of it is `Own` again.
  // cast: make infers its Arms from the merged record, which is keyed by string; the prefixed key map is what the caller typed
  return Object.assign(next, extras) as unknown as Machine<
    State,
    Own &
      Arms<{
        readonly [
          K in keyof Child['transitions'] & string as `${Prefix}${K}`
        ]: Child['transitions'][K]
      }>
  > &
    Pick<M, Extract<keyof M, 'lazyChildren' | 'states'>>
}
