/**
 * Framework-independent declarative state machine (`@doeixd/metakit/machine`) built
 * over `Transition`s: one declaration drives runtime `dispatch` (TEA `update`
 * / Sync journal) and per-message read/write `footprints`; `intent` and
 * `affordances` ask what a partial state allows (UI and agents).
 *
 * Opaque transitions (for arbitrary JS) can coexist beside declarative
 * `Transition`s without breaking types.
 */
import { Option, Pipeable, Result, Schema, SchemaIssue } from 'effect'
import {
  armOf,
  armsOf,
  type AnyTransition,
  type Arms,
  type EmitOf,
  type InputOf,
  type InputServicesOf,
  type Machine,
  type SuppliedOf,
  type TransitionEmit,
} from './machineTypes.js'
import * as Path from './path.js'
import * as Transition from './transition.js'

export { affordances, intent, type Intent } from './can.js'
export { each, type EachLifted } from './machineEach.js'
export {
  phases,
  type Alternative,
  type Alternatives,
  type From,
  type Otherwise,
  type Phase,
  type PhaseEdge,
  type PhaseEdges,
  type PhaseRefs,
  type Phases,
  type PhaseTransition,
} from './machinePhases.js'
export {
  diagram,
  phaseTable,
  reachability,
  type PhaseNameOf,
  type PhaseRow,
  type PhaseTable,
  type Reachability,
} from './machinePhaseGraph.js'
export type {
  ArmOf,
  Arms,
  EmitOf,
  InputOf,
  InputServicesOf,
  Machine,
  MessageOf,
  SuppliedOf,
} from './machineTypes.js'
export { stepObserved, type ObservedWrite } from './transitionObserve.js'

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

/** `value` itself where it satisfies the Schema's type side and every check on it; otherwise a throw naming `label` and the failing field. */
const checkedState = <State>(
  schema: Schema.Codec<State, unknown, unknown, unknown>,
  value: State,
  label: string,
): State => {
  const decoded = Schema.decodeUnknownResult(Schema.toType(schema))(value)
  if (Result.isSuccess(decoded)) return value
  const { issues } = SchemaIssue.makeFormatterStandardSchemaV1()(decoded.failure.issue)
  const failed = issues
    .map(({ path, message }) => `${path?.map(String).join('.') || '(the state)'}: ${message}`)
    .join('; ')
  throw new Error(`[metakit] ${label} is not a state of the machine: ${failed}`)
}

/**
 * The states a reader that needs somewhere to begin (reachability, a walk)
 * starts from: `from`, each checked as `Machine.make` checks `start`, else the
 * machine's `start`. A machine with neither is refused, naming `reader`.
 */
export const startsOf = <State>(
  machine: Pick<Machine<State, never>, 'stateSchema' | 'start'>,
  reader: string,
  from?: ReadonlyArray<State>,
): ReadonlyArray<State> => {
  if (from === undefined) {
    return Option.match(machine.start, {
      onNone: () => {
        throw new Error(
          `[metakit] ${reader} needs a start: the machine has no start; give Machine.make a start, or pass from`,
        )
      },
      onSome: start => [start],
    })
  }
  if (from.length === 0) {
    throw new Error(`[metakit] ${reader} from is empty: it needs at least one state`)
  }
  return from.map((state, index) =>
    checkedState(machine.stateSchema, state, `${reader} from[${index}]`),
  )
}

/**
 * Construct a declarative state machine from a `Schema` and a map of
 * `Transition`s. Its `transitions` are arms: copies named by their keys, so
 * one transition given under two keys gives two arms. An optional `start` is
 * one state, checked against `state` here (a rejected one throws, naming the
 * failing field); readers that need somewhere to begin use it.
 */
export const make = <
  S extends Schema.Top,
  Given extends Readonly<Record<string, AnyTransition<S['Type']>>>,
>(config: {
  readonly state: S
  readonly start?: S['Type']
  readonly transitions: Given
}): Machine<S['Type'], Arms<Given>> => {
  type State = S['Type']
  type Transitions = Arms<Given>
  const footprints: Record<
    string,
    {
      readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
      readonly writes: ReadonlyArray<ReadonlyArray<string>>
    }
  > = {}
  for (const [tag, tr] of Object.entries(config.transitions)) {
    footprints[tag] = Transition.footprint(tr as Transition.Transition<State, never, unknown>)
  }
  const arms = armsOf(config.transitions)
  const stateSchema = config.state as Schema.Codec<State, unknown, unknown, unknown>
  const start = Option.map(Option.fromUndefinedOr(config.start), value =>
    checkedState(stateSchema, value as State, 'Machine.make start'),
  )

  // A tag may come from outside the types (an agent's tool call): `constructor`
  // names a member of `Object.prototype`, not a transition.
  const transitionOf = (
    tag: string,
  ): Option.Option<Transition.Transition<State, unknown, unknown, unknown>> =>
    Object.hasOwn(arms, tag)
      ? Option.some(
          (arms as Readonly<Record<string, unknown>>)[tag] as Transition.Transition<
            State,
            unknown,
            unknown,
            unknown
          >,
        )
      : Option.none()

  const dispatch: Machine<State, Transitions>['dispatch'] = (state, message, options) =>
    Option.match(transitionOf(message._tag), {
      onNone: () =>
        Result.fail(
          new Transition.Refused({ why: Transition.Why.UnknownMessage({ tag: message._tag }) }),
        ),
      onSome: tr =>
        Transition.step(
          tr,
          state,
          message.input,
          'supplied' in message ? message.supplied : {},
          options,
        ) as Result.Result<
          { readonly state: State; readonly emitted: ReadonlyArray<EmitOf<Transitions>> },
          Transition.Refused
        >,
    })

  const update: Machine<State, Transitions>['update'] = (state, message, options) => {
    const res = dispatch(state, message, options)
    return Result.isSuccess(res)
      ? ([res.success.state, res.success.emitted] as const)
      : ([state, []] as const)
  }

  return Object.assign(Object.create(machineProto) as Machine<State, Transitions>, {
    stateSchema,
    start,
    transitions: arms,
    dispatch,
    update,
    footprints: footprints as Machine<State, Transitions>['footprints'],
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
    > & { readonly name: K }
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
  Transition.assertLiftablePath(path)
  return {
    transitions: Object.fromEntries(
      Object.entries(machine.transitions).map(([tag, transition]) => [
        tag,
        armOf(
          Transition.lift(
            path,
            transition as Transition.Transition<Child, unknown, unknown, unknown>,
          ),
          tag,
        ),
      ]),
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
 * (so `dispatch`, `update`, and `affordances` handle `${prefix}${tag}`
 * directly without mutating the original machine).
 */
export const attach = <
  State,
  Own extends Readonly<Record<string, AnyTransition<State>>>,
  Prefix extends string,
  Child extends LazyMachineLike<State>,
>(
  machine: Machine<State, Own>,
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
> => {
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
  // Each of `Own` is already named by its key, so `Arms` of it is `Own` again.
  // cast: make infers its Arms from the merged record, which is keyed by string; the prefixed key map is what the caller typed
  return make({
    state: machine.stateSchema,
    ...Option.match(machine.start, { onNone: () => ({}), onSome: start => ({ start }) }),
    transitions: merged,
  }) as unknown as Machine<
    State,
    Own &
      Arms<{
        readonly [
          K in keyof Child['transitions'] & string as `${Prefix}${K}`
        ]: Child['transitions'][K]
      }>
  >
}
