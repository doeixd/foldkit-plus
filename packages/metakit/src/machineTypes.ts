/**
 * What a Machine is made of: its message and emit types, its arms (the
 * transitions it holds, each named by its tag), and the `Machine` interface.
 * `machine.ts` builds one; `machineEach.ts` lifts one over a list.
 */
import { Option } from 'effect'
import type { Pipeable, Schema } from 'effect'
import type * as Expr from './expr.js'
import type * as Transition from './transition.js'
import { assemble } from './transitionAssemble.js'
import { isTransition, recorded } from './transitionRecorded.js'
import type { Owner } from './transitionShape.js'

export type AnyTransition<State> = {
  readonly _tag: 'Transition'
  readonly when: Expr.Expr<Transition.TransitionEnv<State, never, never>, boolean | null>
  readonly writes: ReadonlyArray<Transition.WriteEquation<State, never, unknown, never>>
}

/** The input a transition or transition contract takes. */
export type InputOf<T> = T extends {
  readonly when: Expr.Expr<Transition.TransitionEnv<never, infer I, never>, boolean | null>
}
  ? I
  : T extends { readonly _input?: () => infer I }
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
 * Tagged wire message union derived from a `Record<Tag, Transition>` map:
 * `{ _tag, input }` per arm, with no `supplied` field (supplied values always
 * come from the host, never from the wire).
 */
export type WireMessageOf<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [K in keyof Transitions & string]: {
    readonly _tag: K
    readonly input: InputOf<Transitions[K]>
  }
}[keyof Transitions & string]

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

/**
 * Marker carried by an arm that answers a named state's running work
 * (declared through `state.<Name>.answers(...)` in `Machine.make({ states })`).
 * Excluded from `Machine.messages` and included in `Machine.answers`.
 */
export interface AnswerArm {
  readonly answerStates: ReadonlyArray<string>
}

/**
 * Marker carried by an internal arm (parent-triggered reactions not callable
 * from outside). Excluded from both `Machine.messages` and `Machine.answers`
 * and refused by `Machine.dispatchClient` and `Compile.machineClient`.
 */
export interface InternalArm {
  readonly internal: true
}

/** Only the arms a client may send (excluding answer arms and internal arms). */
export type ClientTransitions<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [
    K in keyof Transitions & string as Transitions[K] extends AnswerArm | InternalArm ? never : K
  ]: Transitions[K]
}

/** Only the arms that answer a state's running work, for the runner alone. */
export type AnswerTransitions<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [
    K in keyof Transitions & string as Transitions[K] extends AnswerArm ? K : never
  ]: Transitions[K]
}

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

/** A frozen copy of `transition` recording the states whose running work it answers. */
export const asAnswer = <T extends object>(
  transition: T,
  states: ReadonlyArray<string>,
): T & AnswerArm =>
  Object.freeze(
    Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, {
      answerStates: Object.freeze([...states]),
    }),
  )

/** The states whose running work `arm` answers, where it is an answer arm. */
const answerStatesOf = (arm: unknown): Option.Option<ReadonlyArray<string>> =>
  typeof arm === 'object' &&
  arm !== null &&
  'answerStates' in arm &&
  Array.isArray(arm.answerStates) &&
  arm.answerStates.length > 0
    ? Option.some(arm.answerStates as ReadonlyArray<string>)
    : Option.none()

/** Whether `arm` answers a state's running work rather than a client intent. */
export const isAnswerArm = (arm: unknown): arm is AnswerArm => Option.isSome(answerStatesOf(arm))

/** A frozen copy of `transition` marked as an internal arm, excluded from wire Schemas and client dispatch. */
export const asInternal = <T extends object>(transition: T): T & InternalArm =>
  Object.freeze(
    Object.assign(Object.create(Object.getPrototypeOf(transition)) as T, transition, {
      internal: true as const,
    }),
  )

/** Whether `arm` is an internal arm (excluded from both `Machine.messages` and `Machine.answers`). */
export const isInternalArm = (arm: unknown): arm is InternalArm =>
  typeof arm === 'object' &&
  arm !== null &&
  'internal' in arm &&
  (arm as { readonly internal?: unknown }).internal === true

/** Whether `arm` is client-callable (neither an answer arm nor an internal arm). */
export const isClientArm = (arm: unknown): boolean => !isAnswerArm(arm) && !isInternalArm(arm)

/** Copy `from`'s answer-arm record onto `to` when `from` is an answer arm. */
export const preserveAnswer = <T extends object>(from: unknown, to: T): T =>
  Option.match(answerStatesOf(from), {
    onNone: () => to,
    onSome: states => asAnswer(to, states),
  })

/** Copy `from`'s answer or internal origin marker onto `to`. */
export const preserveOrigin = <T extends object>(from: unknown, to: T): T => {
  const withAnswer = preserveAnswer(from, to)
  return isInternalArm(from) ? asInternal(withAnswer) : withAnswer
}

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

/** The Schema an arm is bound to at its root and the ones it carries. */
interface Bound {
  readonly stateSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly carried: ReadonlyArray<Owner>
}

/**
 * Re-assemble an arm so its step keeps the machine's `stateSchema`: bound at
 * the root where the arm carries no Schema (e.g. lifted via `Path.of` or
 * `Machine.each`), carried at the root beside the arm's own where the arm
 * brings a different one. An arm's type may be over a wider state than the
 * machine's (its guard reads the state contravariantly), so its own Schema
 * alone would let a step leave a state the machine's Schema rejects.
 */
export const withStateSchema = <State>(
  arm: AnyTransition<State>,
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
): AnyTransition<State> => {
  if (!isTransition(arm)) return arm
  const keeps = (schema: Schema.Top): boolean => schema.ast === stateSchema.ast
  const bound = Option.match(arm.stateSchema, {
    onNone: (): Option.Option<Bound> =>
      Option.some({ stateSchema: Option.some(stateSchema), carried: arm.carried }),
    onSome: (own): Option.Option<Bound> =>
      keeps(own) || arm.carried.some(owner => owner.at.length === 0 && keeps(owner.schema))
        ? Option.none()
        : Option.some({
            stateSchema: arm.stateSchema,
            carried: [{ schema: stateSchema, at: [] }, ...arm.carried],
          }),
  })
  if (Option.isNone(bound)) return arm
  const base = assemble({
    stateSchema: bound.value.stateSchema,
    inputSchema: arm.inputSchema,
    suppliedSchema: arm.suppliedSchema,
    carried: bound.value.carried,
    when: arm.when,
    writes: arm.writes,
    emits: arm.emits,
    ensures: arm.ensures,
  })
  // Preserve recorded input/supplied checks where the arm carries no Schema for them (e.g. a loaded transition).
  const assembled =
    Option.isSome(arm.inputSchema) && Option.isSome(arm.suppliedSchema)
      ? base
      : recorded({
          ...base,
          accepts: {
            input: Option.isSome(arm.inputSchema) ? base.accepts.input : arm.accepts.input,
            supplied: Option.isSome(arm.suppliedSchema)
              ? base.accepts.supplied
              : arm.accepts.supplied,
          },
          keeps: {
            ...base.keeps,
            input: Option.isSome(arm.inputSchema) ? base.keeps.input : arm.keeps.input,
            supplied: Option.isSome(arm.suppliedSchema) ? base.keeps.supplied : arm.keeps.supplied,
          },
        })
  const withPlace = Option.match(placementOf(arm), {
    onNone: () => assembled,
    onSome: place => placed(assembled, place),
  })
  const withMeta =
    'phaseEdges' in arm
      ? Object.assign(withPlace, {
          phaseEdges: (arm as { readonly phaseEdges: unknown }).phaseEdges,
        })
      : withPlace
  // cast: re-assembled arm has the same input/emit/supplied types as `arm`
  return preserveOrigin(arm, withMeta) as unknown as AnyTransition<State>
}
