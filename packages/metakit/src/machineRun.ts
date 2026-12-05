/**
 * Running a machine: `dispatch` steps the arm a message names, and `update`
 * is the same step in the shape a TEA runtime's `update` returns.
 */
import { Option, Result } from 'effect'
import type { ReaderOptions } from './expr.js'
import type { EmitOf, Machine, MessageOf } from './machineTypes.js'
import { step } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Refused, Why, type StepResult } from './transitionStep.js'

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
 * keeps `state`'s identity. `options.foreign` holds the implementations of
 * the foreign operations the transitions call.
 */
export const dispatch = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: NoInfer<MessageOf<Transitions>>,
  options?: ReaderOptions,
): Result.Result<StepResult<State, EmitOf<Transitions>>, Refused> =>
  Option.match(armOf<State>(machine.transitions, message._tag), {
    onNone: () => Result.fail(new Refused({ why: Why.UnknownMessage({ tag: message._tag }) })),
    onSome: transition =>
      // cast: the arm `message._tag` names emits one of the machine's records
      step(
        transition,
        state,
        message.input,
        'supplied' in message ? message.supplied : {},
        options,
      ) as Result.Result<StepResult<State, EmitOf<Transitions>>, Refused>,
  })

/**
 * `dispatch` as a TEA runtime's `update` answers: `[nextState, emitted]`,
 * with `state` itself and nothing emitted where the step is refused.
 */
export const update = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<State>,
  message: NoInfer<MessageOf<Transitions>>,
  options?: ReaderOptions,
): readonly [State, ReadonlyArray<EmitOf<Transitions>>] =>
  Result.match(dispatch(machine, state, message, options), {
    onSuccess: ({ state: next, emitted }) => [next, emitted] as const,
    onFailure: () => [state, []] as const,
  })
