/**
 * Running a transition: `step` evaluates its guard, writes and emitted
 * records against a state (`stepWith` handed evaluation), and `Refused`
 * says why it could not.
 */
import { Result } from 'effect'
import type { ReaderOptions } from './expr.js'
import type * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { descriptorOf, hasOwn } from './platform.js'
import type { Transition, WriteEquation } from './transitionShape.js'
import { Refused, stepWith, unreadable, Why, type StepResult } from './transitionStep.js'

export { Origin, Refused, Why, type StepResult } from './transitionStep.js'
export { CheckingStages, type CheckingStage } from './writeStepOrder.js'

/** What `step` takes for a transition's supplied values: nothing for one that declares none. */
export type SuppliedArgs<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: NoInfer<Supplied> | undefined, options?: ReaderOptions]
  : [supplied: NoInfer<Supplied>, options?: ReaderOptions]

/**
 * Execute `transition` on `(state, input)` with the values it is `supplied`,
 * returning the next state and the records it emits, or
 * `Result.fail(Refused)`: where `input` or `supplied` is not a value of its
 * Schema (the proofs of a transition assume each is), where `when` is not
 * true, where a written or emitted value or an emit's condition is refused,
 * where a write targets a field inside an Option or under a missing parent,
 * or where it writes a field of a union's variants that the variant the
 * state holds there does not declare (`{ _tag: 'Closed' }` and a write of
 * `phase.draft`, which only `Editing` has), or where it writes the union's
 * tag alone to another variant.
 *
 * All right-hand sides evaluate against the pre-state (simultaneous update).
 * A no-op returns the exact `state` reference it was given. A transition
 * that calls a foreign operation runs only with `options.foreign` holding
 * its implementation; otherwise the call is refused as `unsupported`.
 */
export const step = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<StepResult<State, Emit>, Refused> => evaluateStep(transition, state, input, args)

/** `step`, calling `onWrite` for each write that changed the state; `stepObserved` is its one caller. */
export const evaluateStep = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: State,
  input: Input,
  [supplied, options]: SuppliedArgs<Supplied>,
  onWrite?: (
    write: WriteEquation<State, Input, unknown, Supplied>,
    before: State,
    after: State,
  ) => void,
): Result.Result<StepResult<State, Emit>, Refused> => {
  const foreign = foreignOf(options)
  if (Result.isFailure(foreign)) return Result.fail(foreign.failure)
  return stepWith(
    (node, env) => evalNode(node, env, foreign.success),
    transition,
    state,
    input,
    supplied,
    onWrite,
  )
}

/**
 * The foreign implementations a host's `options` give, read once by its own
 * data property, so no getter or trap of the caller's runs again during the
 * step; a read that throws refuses the step as `Unreadable` at `Supplied`,
 * a getter in its place as `Supplied`.
 */
const foreignOf = (
  options: ReaderOptions | undefined,
): Result.Result<Node.ForeignImplementations | undefined, Refused> => {
  if (options === null || typeof options !== 'object') return Result.succeed(undefined)
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = descriptorOf(options, 'foreign')
  } catch {
    return Result.fail(new Refused({ why: unreadable('Supplied') }))
  }
  if (descriptor === undefined) return Result.succeed(undefined)
  if (!hasOwn(descriptor, 'value')) return Result.fail(new Refused({ why: Why.Supplied() }))
  const value = descriptor.value
  if (value === undefined) return Result.succeed(undefined)
  return value !== null && typeof value === 'object'
    ? Result.succeed(value)
    : Result.fail(new Refused({ why: Why.Supplied() }))
}

/**
 * Execute `transition` on `(state, input)`, returning `Result<State, Refused>`.
 */
export const run = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<State, Refused> =>
  Result.map(step(transition, state, input, ...args), s => s.state)
