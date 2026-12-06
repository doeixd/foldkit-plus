/**
 * Running a machine: `dispatch` steps the arm a message names, and `update`
 * is the same step in the shape a TEA runtime's `update` returns.
 */
import { Option, Result } from 'effect'
import type { ReaderOptions } from './expr.js'
import type { EmitOf, Machine, MessageOf, SuppliedOf, WireMessageOf } from './machineTypes.js'
import { step } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Refused, Why, type StepResult } from './transitionStep.js'

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never

/** Union of non-empty supplied shapes across the arms `M` can name (`never` if none). */
type NeededSuppliedUnion<Transitions extends Readonly<Record<string, unknown>>, M> = M extends {
  readonly _tag: infer K extends keyof Transitions & string
}
  ? [keyof SuppliedOf<Transitions[K]>] extends [never]
    ? never
    : SuppliedOf<Transitions[K]>
  : never

/** The supplied values required by the arm(s) `M` can name, intersected across the union. */
type NeededSupplied<Transitions extends Readonly<Record<string, unknown>>, M> = [
  NeededSuppliedUnion<Transitions, M>,
] extends [never]
  ? unknown
  : UnionToIntersection<NeededSuppliedUnion<Transitions, M>>

/** Options for `Machine.dispatch` / `Machine.update` carrying host-provided `supplied` values. */
export interface DispatchOptions<Supplied> extends ReaderOptions {
  readonly supplied: Supplied
}

/** Trailing arguments for stepping a wire message: `{ supplied }` is required whenever any arm in `M` declares supplied values. */
export type WireDispatchArgs<Transitions extends Readonly<Record<string, unknown>>, M> = [
  keyof NeededSupplied<Transitions, M>,
] extends [never]
  ? [options?: ReaderOptions]
  : [options: DispatchOptions<NoInfer<NeededSupplied<Transitions, M>>>]

// A tag may come from outside the types (an agent's tool call): `constructor`
// names a member of `Object.prototype`, not a transition.
const armOf = <State>(
  transitions: Readonly<Record<string, unknown>>,
  tag: string,
): Option.Option<Transition<State, unknown, unknown, unknown>> =>
  Object.hasOwn(transitions, tag)
    ? Option.some(transitions[tag] as Transition<State, unknown, unknown, unknown>)
    : Option.none()

/**
 * Step `machine` by the tagged message `{ _tag, input }` against `state`:
 * the next state and the records the step emits, or `Result.fail(Refused)`
 * where the message names no transition or the transition refuses. A no-op
 * keeps `state`'s identity.
 *
 * For a wire message decoded by `Machine.messages` or `Machine.answers` (which
 * never carries `supplied`), pass host-provided supplied values as
 * `{ supplied }` in the fourth argument; host-provided `supplied` always takes
 * precedence over any `supplied` field on `message`. `options.foreign` holds
 * the implementations of the foreign operations the transitions call.
 */
const dispatchImpl = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: State,
  message: { readonly _tag: string; readonly input: unknown; readonly supplied?: unknown },
  options?: ReaderOptions & { readonly supplied?: unknown },
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused> => {
  const supplied =
    options !== undefined && Object.hasOwn(options, 'supplied')
      ? (options.supplied ?? {})
      : 'supplied' in message && message.supplied !== undefined
        ? message.supplied
        : {}
  return Option.match(armOf<State>(machine.transitions, message._tag), {
    onNone: () => Result.fail(new Refused({ why: Why.UnknownMessage({ tag: message._tag }) })),
    onSome: transition =>
      // cast: the arm `message._tag` names emits one of the machine's records
      step(transition, state, message.input, supplied, options) as Result.Result<
        StepResult<State, EmitOf<Transitions>>,
        Refused
      >,
  })
}

export function dispatch<State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: NoInfer<MessageOf<Transitions>>,
  options?: ReaderOptions,
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused>
export function dispatch<
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  M extends WireMessageOf<NoInfer<Transitions>>,
>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: M,
  ...args: WireDispatchArgs<Transitions, M>
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused>
export function dispatch<State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: { readonly _tag: string; readonly input: unknown; readonly supplied?: unknown },
  options?: ReaderOptions & { readonly supplied?: unknown },
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused> {
  return dispatchImpl(machine, state, message, options)
}

/**
 * `dispatch` as a TEA runtime's `update` answers: `[nextState, emitted]`,
 * with `state` itself and nothing emitted where the step is refused.
 * Pass host-provided supplied values via `{ supplied }` for wire messages.
 */
export function update<State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: NoInfer<MessageOf<Transitions>>,
  options?: ReaderOptions,
): readonly [State, ReadonlyArray<EmitOf<Transitions>>]
export function update<
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  M extends WireMessageOf<NoInfer<Transitions>>,
>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: M,
  ...args: WireDispatchArgs<Transitions, M>
): readonly [State, ReadonlyArray<EmitOf<Transitions>>]
export function update<State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: { readonly _tag: string; readonly input: unknown; readonly supplied?: unknown },
  options?: ReaderOptions & { readonly supplied?: unknown },
): readonly [State, ReadonlyArray<EmitOf<Transitions>>] {
  return Result.match(dispatchImpl(machine, state, message, options), {
    onSuccess: ({ state: next, emitted }) => [next, emitted] as const,
    onFailure: () => [state, []] as const,
  })
}
