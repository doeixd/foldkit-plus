/**
 * What a Machine is made of: its message and emit types, its arms (the
 * transitions it holds, each named by its tag), and the `Machine` interface.
 * `machine.ts` builds one; `machineEach.ts` lifts one over a list.
 */
import { Option } from 'effect'
import type { Pipeable, Schema } from 'effect'
import type * as Expr from './expr.js'
import type * as Transition from './transition.js'

export type AnyTransition<State> = {
  readonly _tag: 'Transition'
  readonly when: Expr.Expr<Transition.TransitionEnv<State, never, never>, boolean | null>
  readonly writes: ReadonlyArray<Transition.WriteEquation<State, never, unknown, never>>
}

/** The input a transition takes. */
export type InputOf<T> = T extends {
  readonly when: Expr.Expr<Transition.TransitionEnv<never, infer I, never>, boolean | null>
}
  ? I
  : never

/** The services a transition's input Schema needs (`Transition`'s `InputServices`); `unknown` where none is recorded. */
export type InputServicesOf<T> = T extends {
  readonly inputSchema: Option.Option<Schema.Codec<any, any, infer R, any>>
}
  ? R
  : unknown

export type TransitionEmit<T> = T extends { readonly _emit?: () => infer E } ? E : never
/** Values the host supplies to a transition. */
export type SuppliedOf<T> = T extends { readonly _supplied?: () => infer S } ? S : never

/**
 * Tagged message union derived from a `Record<Tag, Transition>` map. A
 * transition that declares supplied values carries them in its message, so a
 * replay runs it with the values the first run was given.
 */
export type MessageOf<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [K in keyof Transitions & string]: {
    readonly _tag: K
    readonly input: InputOf<Transitions[K]>
  } & ([keyof SuppliedOf<Transitions[K]>] extends [never]
    ? unknown
    : { readonly supplied: SuppliedOf<Transitions[K]> })
}[keyof Transitions & string]

export type EmitOf<Transitions extends Readonly<Record<string, unknown>>> = TransitionEmit<
  Transitions[keyof Transitions]
>

// A member registered again (a child's arm in `compose`, a machine's in `attach`) drops the name it had.
type Unnamed<T> = T extends { readonly name: string } ? Omit<T, 'name'> : T

/**
 * A machine's transitions as it holds them, each an *arm*: a copy of the
 * transition it was given carrying the tag it was registered under as `name`.
 */
export type Arms<Transitions> = {
  readonly [K in keyof Transitions & string]: Unnamed<Transitions[K]> & { readonly name: K }
}

/** Any one arm of a machine whose transitions are `Transitions`. */
export type ArmOf<Transitions> = {
  [K in keyof Transitions & string]: Transitions[K] & { readonly name: K }
}[keyof Transitions & string]

/**
 * A frozen copy of `transition` (same prototype, same fields) named `name`; the transition given is not
 * written to. An arm already named `name` is returned as it is, so `attach` and `compose` keep the arms a
 * taker was handed from the machine they were built on.
 */
export const armOf = <T extends object>(
  transition: T,
  name: string,
): T & { readonly name: string } =>
  'name' in transition && transition.name === name
    ? (transition as T & { readonly name: string })
    : Object.freeze(
        Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, { name }),
      )

export const armsOf = <Transitions extends Readonly<Record<string, object>>>(
  transitions: Transitions,
): Arms<Transitions> =>
  Object.fromEntries(
    Object.entries(transitions).map(([tag, transition]) => [tag, armOf(transition, tag)]),
  ) as Arms<Transitions>

/**
 * Where a lifted arm's machine is placed in the machine that holds it, so a
 * reader of phases answers for the parent with the child's states nested:
 * the place, the parent state that holds it (none where every state does),
 * the child, the child's own tag for the arm, whether the child is placed
 * over each row of a keyed list there, and that list's key, which the arm's
 * input carries.
 */
export interface Placement {
  readonly at: ReadonlyArray<string>
  readonly state: Option.Option<string>
  readonly machine: Machine<unknown, Readonly<Record<string, unknown>>>
  readonly tag: string
  readonly each: boolean
  readonly key: Option.Option<string>
}

/** A frozen copy of the lifted `transition` that records where its child is placed. */
export const placed = <T extends object>(
  transition: T,
  place: Placement,
): T & { readonly place: Placement } =>
  Object.freeze(
    Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, { place }),
  )

/**
 * The key under which `Machine.states` keeps the lowering of its states, which
 * `Machine.make` calls: a machine of a given state imports none of it. The
 * same key on each copy of the package, so either copy's `make` reads it.
 */
export const lowerStates: unique symbol = /*#__PURE__*/ Symbol.for('metakit/Machine.states')

/** The placement an arm records, where it was lifted from a child machine. */
export const placementOf = (arm: unknown): Option.Option<Placement> =>
  typeof arm === 'object' && arm !== null && 'place' in arm
    ? Option.some(arm.place as Placement)
    : Option.none()

export interface Machine<State, Transitions extends Readonly<Record<string, unknown>>>
  extends Pipeable.Pipeable {
  readonly stateSchema: Schema.Codec<State, unknown, unknown, unknown>
  /**
   * The state a run begins in, checked against `stateSchema` where the machine
   * is defined; none where `Machine.make` was not given one.
   */
  readonly start: Option.Option<State>
  /**
   * The arms: each transition the machine was given, copied and carrying
   * its tag as `name`. Hand one to `intent`, `Pairs.walkPair` or
   * `Prove.machine`'s `pin` to name that transition.
   */
  readonly transitions: Transitions
}
