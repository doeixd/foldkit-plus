/**
 * A transition's step over any evaluation: `stepWith` asks the evaluator it
 * is handed for the guard, the written values and the emitted records, and
 * writes them into the state; `Refused` says why it could not. It imports no
 * reader: `Transition.step` hands it evaluation, and a lifted child's opaque
 * term hands it the evaluator of whichever reader runs the term.
 */
import { Data, Option, Result } from 'effect'
import { Absent } from './absent.js'
import * as Node from './node.js'
import * as Path from './path.js'
import { isHeldList, readAt, rowAtSegment, setAt } from './pathStore.js'
import type {
  Transition,
  TransitionEnv,
  TransitionWrite,
  WriteEquation,
} from './transitionShape.js'
import { admits } from './valueCheck.js'
import { holdWrite } from './writeHoldRun.js'
import { insideOptionProblem, missingParentProblem, variantProblem } from './writeStepChecks.js'
import { StepOrder, unhandledStage, WriteOrder } from './writeStepOrder.js'

/** The reason a transition could not run or a machine could not dispatch its message. */
export type Why = Data.TaggedEnum<{
  Input: {}
  Supplied: {}
  UnknownMessage: { readonly tag: string }
  Guard: { readonly answer: false | null }
  GuardRefused: { readonly refusal: Node.Refusal }
  Evaluation: { readonly refusal: Node.Refusal }
  Unwritable: { readonly target: ReadonlyArray<string>; readonly detail: string }
}>

export const Why = Data.taggedEnum<Why>()

/** A failed step or dispatch. Match on `why` for the cause, or read `reason` for its text. */
export class Refused extends Data.TaggedError('Refused')<{
  readonly why: Why
}> {
  get reason(): string {
    return Why.$match(this.why, {
      Input: () => 'the input is not a value of its Schema',
      Supplied: () => 'a supplied value is not a value of its Schema',
      UnknownMessage: ({ tag }) => `unknown message "${tag}"`,
      Guard: () => 'transition guard evaluated to false',
      GuardRefused: () => 'transition guard evaluated to false',
      Evaluation: ({ refusal }) => `evaluation refused: ${refusal.message}`,
      Unwritable: ({ target, detail }) => `"${Path.format(target)}" ${detail}`,
    })
  }

  override get message(): string {
    return this.reason
  }
}

export type StepResult<State, Emit> = {
  readonly state: State
  readonly emitted: ReadonlyArray<Emit>
}

/**
 * `Transition.step` with every term read by `evaluate`, calling `onWrite`
 * for each write that changed the state. An opaque term that steps a
 * transition (as `Machine.each` steps a child) hands it the `evaluate` its
 * own `run` was handed, so the step is read by whichever reader runs the term.
 */
export const stepWith = <State, Input, Emit, Supplied>(
  evaluate: Node.Evaluate,
  transition: Transition<State, Input, Emit, Supplied>,
  state: State,
  input: Input,
  supplied: Supplied | undefined,
  onWrite?: (
    write: WriteEquation<State, Input, unknown, Supplied>,
    before: State,
    after: State,
  ) => void,
): Result.Result<StepResult<State, Emit>, Refused> => {
  const given = supplied ?? ({} as Supplied)
  const env: TransitionEnv<State, Input, Supplied> = { state, input, supplied: given }
  const refusals: Array<Node.Refusal> = []
  const valueOf = (node: Node.Node): unknown => {
    const value = evaluate(node, env)
    if (Node.isRefusal(value)) refusals.push(value)
    return value
  }
  let computed: ReadonlyArray<unknown> = []
  const emitted: Array<Emit> = []
  let nextState = state
  for (const stage of StepOrder) {
    switch (stage) {
      case 'Input':
        if (!admits(transition.accepts.input, input)) {
          return Result.fail(new Refused({ why: Why.Input() }))
        }
        break
      case 'Supplied':
        if (!admits(transition.accepts.supplied, given)) {
          return Result.fail(new Refused({ why: Why.Supplied() }))
        }
        break
      case 'Guard': {
        const refused = guardRefusal(evaluate(transition.when.node, env))
        if (Option.isSome(refused)) return Result.fail(refused.value)
        break
      }
      case 'WriteValues':
        computed = transition.writes.map(eq => valueOf(eq.value.node))
        break
      case 'EmitValues':
        for (const entry of transition.emits) {
          const fires = Option.match(entry.when, { onNone: () => true, onSome: valueOf })
          if (fires !== true) continue
          emitted.push({
            _tag: entry.tag,
            ...Object.fromEntries(entry.fields.map(([name, node]) => [name, valueOf(node)])),
          } as Emit)
        }
        break
      case 'Writes': {
        // A value refused, the first refusal refuses the step and no write is made.
        const refusal = refusals[0]
        if (refusal !== undefined) {
          if (refusal.cause instanceof Refused) return Result.fail(refusal.cause)
          return Result.fail(new Refused({ why: Why.Evaluation({ refusal }) }))
        }
        for (const [index, computedValue] of computed.entries()) {
          const write = transition.writes[index]!
          const written = writeOne(state, nextState, write, computedValue)
          if (Result.isFailure(written)) return Result.fail(written.failure)
          if (onWrite !== undefined && !Object.is(nextState, written.success))
            onWrite(write, nextState, written.success)
          nextState = written.success
        }
        break
      }
      default:
        return unhandledStage(stage)
    }
  }
  return Result.succeed({ state: nextState, emitted })
}

/** The refusal of a guard's answer that is not exactly `true`. */
const guardRefusal = (answer: unknown): Option.Option<Refused> => {
  if (answer === true) return Option.none()
  if (answer === false || answer === null || answer === undefined) {
    return Option.some(new Refused({ why: Why.Guard({ answer: answer ?? null }) }))
  }
  const refusal = Node.isRefusal(answer)
    ? answer
    : Node.illTyped('transition guard', 'a boolean', answer)
  return Option.some(new Refused({ why: Why.GuardRefused({ refusal }) }))
}

/**
 * One write of `computedValue` into `current`, its checks in `WriteOrder`:
 * the variant against the state `before` the step, the rest against the
 * state the earlier writes left.
 */
const writeOne = <State>(
  before: State,
  current: State,
  write: Pick<
    TransitionWrite<unknown, unknown, unknown, unknown>,
    'target' | 'variant' | 'holds' | 'optionHold'
  >,
  computedValue: unknown,
): Result.Result<State, Refused> => {
  const { target } = write
  let value = computedValue
  let next = current
  for (const stage of WriteOrder) {
    switch (stage) {
      case 'Variant': {
        const variant = unwritable(target, variantProblem(before, computedValue, write.variant))
        if (Option.isSome(variant)) return Result.fail(variant.value)
        break
      }
      case 'Hold':
        if (value !== Absent) {
          value = holdWrite(
            value,
            readAt(target, current, false),
            current,
            write.holds ?? write.optionHold,
          )
          if (Node.isRefusal(value)) {
            return Result.fail(new Refused({ why: Why.Evaluation({ refusal: value }) }))
          }
        }
        break
      case 'InsideOption': {
        const inside = unwritable(target, insideOptionProblem(current, target))
        if (Option.isSome(inside)) return Result.fail(inside.value)
        break
      }
      case 'MissingParent': {
        const missing = unwritable(target, missingParentProblem(current, target))
        if (Option.isSome(missing)) return Result.fail(missing.value)
        break
      }
      case 'Mutate': {
        const put = putAt(current, target, value)
        if (Result.isFailure(put)) return put
        next = put.success
        break
      }
      default:
        return unhandledStage(stage)
    }
  }
  return Result.succeed(next)
}

/** A write check's problem with `target`, as the step's refusal. */
const unwritable = (
  target: ReadonlyArray<string>,
  problem: Option.Option<string>,
): Option.Option<Refused> =>
  Option.map(problem, detail => new Refused({ why: Why.Unwritable({ target, detail }) }))

/**
 * Store the value prepared by `holdWrite`, once `target`'s parents are
 * checked. Null written onto an absent key leaves it absent, and an opaque
 * write's `Absent` deletes the key.
 */
const putAt = <State>(
  state: State,
  target: ReadonlyArray<string>,
  value: unknown,
): Result.Result<State, Refused> => {
  // An absent key reads as null, so null written onto one, or a deletion, leaves it absent.
  if ((value === null || value === Absent) && Option.isNone(readAt(target, state, false))) {
    return Result.succeed(state)
  }
  if (value === Absent && target.length === 0) {
    return Result.fail(
      new Refused({
        why: Why.Unwritable({ target, detail: 'cannot be deleted: write the whole value' }),
      }),
    )
  }
  try {
    // cast: removeAt copies the state's own shape, less one key
    if (value === Absent) return Result.succeed(removeAt(state, target, 0) as State)
    return Result.succeed(setAt(target, state, value))
  } catch (err) {
    if (Node.isRefusal(err)) {
      return Result.fail(new Refused({ why: Why.Evaluation({ refusal: err }) }))
    }
    throw err
  }
}

/** `current` without the key at `target` from `index` on, copied along the spine; the parent checks found every parent holds a record. */
const removeAt = (current: unknown, target: ReadonlyArray<string>, index: number): unknown => {
  const key = target[index]!
  if (isHeldList(current)) {
    const row = rowAtSegment(current, key)
    if (Option.isNone(row)) return current
    const idx = Number(key)
    const next =
      index === target.length - 1
        ? current.rebuild([...current.toArray().slice(0, idx), ...current.toArray().slice(idx + 1)])
        : current.setAt(idx, removeAt(row.value, target, index + 1))
    if (Node.isRefusal(next)) throw next
    return next
  }
  const record = current as Readonly<Record<string, unknown>>
  if (index === target.length - 1) {
    if (Array.isArray(current)) {
      const idx = Number(key)
      return Number.isInteger(idx) && idx >= 0 && idx < current.length
        ? [...current.slice(0, idx), ...current.slice(idx + 1)]
        : current
    }
    const { [key]: _removed, ...rest } = record
    return rest
  }
  const child = removeAt(record[key], target, index + 1)
  if (Array.isArray(current)) {
    const next: Array<unknown> = [...current]
    next[Number(key)] = child
    return next
  }
  return { ...record, [key]: child }
}
