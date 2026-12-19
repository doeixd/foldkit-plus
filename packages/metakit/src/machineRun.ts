/**
 * Running a machine: `dispatch` steps any arm a message names (for hosts and
 * effect runners), `dispatchClient` steps only client-callable arms (refusing
 * answer arms), and `update` is `dispatch` in the shape a TEA runtime's
 * `update` returns. None of them reads `supplied` from the message: supplied
 * values come only from host `options.supplied`, and any message carrying a
 * `supplied` property is refused.
 */
import { Result } from 'effect'
import type { ReaderOptions } from './expr.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import {
  isClientArm,
  type ClientTransitions,
  type EmitOf,
  type Machine,
  type SuppliedOf,
  type WireMessageOf,
} from './machineTypes.js'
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

/** Options for `Machine.dispatch` / `Machine.dispatchClient` / `Machine.update` carrying host-provided `supplied` values. */
export interface DispatchOptions<Supplied> extends ReaderOptions {
  readonly supplied: Supplied
}

/** Trailing arguments for stepping a wire message: `{ supplied }` is required whenever any arm in `M` declares supplied values. */
export type WireDispatchArgs<Transitions extends Readonly<Record<string, unknown>>, M> = [
  keyof NeededSupplied<Transitions, M>,
] extends [never]
  ? [options?: ReaderOptions]
  : [options: DispatchOptions<NoInfer<NeededSupplied<Transitions, M>>>]

type MessageKeys<M> = M extends unknown ? keyof M : never
type HostSuppliedOnly<M> = 'supplied' extends MessageKeys<M> ? never : unknown

/** A refusal of the message or host options, as `Transition.Why` gives it. */
const messageRefusal = (why: MessageWhy): Why => {
  switch (why._tag) {
    case 'Supplied':
      return Why.Supplied()
    case 'Input':
      return Why.Input()
    case 'UnknownMessage':
      return Why.UnknownMessage({ tag: why.tag })
    case 'Unreadable':
      return Why.Unreadable({ stage: why.stage, at: [], kind: why.kind })
    default:
      return why satisfies never
  }
}

/**
 * Steps the arm a message names. The message and the host's options are
 * read once (`dispatched`, which the lowered machine runs too): a tag from
 * outside the types (an agent's tool call) names an own arm only, so
 * `constructor` names no transition.
 */
const dispatchImpl = <State, Transitions extends Readonly<Record<string, unknown>>, Emit>(
  machine: Machine<State, Transitions>,
  state: State,
  message: { readonly _tag: string; readonly input: unknown },
  options: (ReaderOptions & { readonly supplied?: unknown }) | undefined,
  clientOnly: boolean,
): Result.Result<StepResult<State, Emit>, Refused> => {
  const read = dispatched(
    machine.transitions,
    message,
    options,
    arm => !clientOnly || isClientArm(arm),
  )
  if (!read.ok) return Result.fail(new Refused({ why: messageRefusal(read.why) }))
  // cast: an arm of a machine is a transition over its state, emitting one of the permitted arms' records
  const transition = read.arm as Transition<State, unknown, Emit, unknown>
  return step(transition, state, read.input, read.supplied, options)
}

/**
 * Step `machine` by the tagged message `{ _tag, input }` against `state`:
 * the next state and the records the step emits, or `Result.fail(Refused)`
 * where the message names no transition, carries a `supplied` property, or
 * the transition refuses. A no-op keeps `state`'s identity.
 *
 * Accepts both client arms and effect-answer arms (the runner's entry point);
 * for untrusted client/wire input use `Machine.dispatchClient`, which also
 * refuses answer arms. Supplied values come only from `{ supplied }` in the
 * fourth argument — never from `message`. `options.foreign` holds the
 * implementations of the foreign operations the transitions call.
 */
export function dispatch<
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  M extends WireMessageOf<NoInfer<Transitions>>,
>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: M & HostSuppliedOnly<NoInfer<M>>,
  ...args: WireDispatchArgs<Transitions, M>
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused> {
  return dispatchImpl<State, Transitions, EmitOf<Transitions>>(
    machine,
    state,
    message,
    args[0],
    false,
  )
}

/**
 * Step a client arm decoded by `Machine.messages`. Refuses effect-answer
 * arms and messages carrying a `supplied` property. Pass any host-provided
 * values as `{ supplied }` in the fourth argument.
 */
export function dispatchClient<
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  M extends WireMessageOf<ClientTransitions<NoInfer<Transitions>>>,
>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: M & HostSuppliedOnly<NoInfer<M>>,
  ...args: WireDispatchArgs<ClientTransitions<Transitions>, M>
): Result.Result<StepResult<State, EmitOf<ClientTransitions<Transitions>>>, Refused> {
  return dispatchImpl<State, Transitions, EmitOf<ClientTransitions<Transitions>>>(
    machine,
    state,
    message,
    args[0],
    true,
  )
}

/**
 * `dispatch` as a TEA runtime's `update` answers: `[nextState, emitted]`,
 * with `state` itself and nothing emitted where the step is refused.
 * Pass host-provided values as `{ supplied }` in the fourth argument.
 */
export function update<
  State,
  Transitions extends Readonly<Record<string, unknown>>,
  M extends WireMessageOf<NoInfer<Transitions>>,
>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: M & HostSuppliedOnly<NoInfer<M>>,
  ...args: WireDispatchArgs<Transitions, M>
): readonly [State, ReadonlyArray<EmitOf<Transitions>>] {
  return Result.match(dispatch<State, Transitions, M>(machine, state, message, ...args), {
    onSuccess: ({ state: next, emitted }) => [next, emitted] as const,
    onFailure: () => [state, []] as const,
  })
}
