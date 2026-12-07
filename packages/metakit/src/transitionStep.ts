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
import { formatValue } from './ops/format.js'
import * as Path from './path.js'
import { isHeldList, readAt, rowAtSegment, setAt } from './pathStore.js'
import type {
  TagWrite,
  Transition,
  TransitionEnv,
  VariantWrite,
  WriteEquation,
} from './transitionShape.js'
import { admits } from './valueCheck.js'
import { holdWrite } from './writeHoldRun.js'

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
  if (!admits(transition.accepts.input, input)) {
    return Result.fail(new Refused({ why: Why.Input() }))
  }
  if (!admits(transition.accepts.supplied, given)) {
    return Result.fail(new Refused({ why: Why.Supplied() }))
  }
  const answer = evaluate(transition.when.node, env)
  if (answer !== true) {
    if (answer === false || answer === null || answer === undefined) {
      return Result.fail(new Refused({ why: Why.Guard({ answer: answer ?? null }) }))
    }
    const refusal = Node.isRefusal(answer)
      ? answer
      : Node.illTyped('transition guard', 'a boolean', answer)
    return Result.fail(new Refused({ why: Why.GuardRefused({ refusal }) }))
  }
  const refusals: Array<Node.Refusal> = []
  const valueOf = (node: Node.Node): unknown => {
    const value = evaluate(node, env)
    if (Node.isRefusal(value)) refusals.push(value)
    return value
  }
  const computed = transition.writes.map(eq => valueOf(eq.value.node))
  const emitted: Array<Emit> = []
  for (const entry of transition.emits) {
    const fires = Option.match(entry.when, { onNone: () => true, onSome: valueOf })
    if (fires !== true) continue
    emitted.push({
      _tag: entry.tag,
      ...Object.fromEntries(entry.fields.map(([name, node]) => [name, valueOf(node)])),
    } as Emit)
  }
  const refusal = refusals[0]
  if (refusal !== undefined) {
    if (refusal.cause instanceof Refused) return Result.fail(refusal.cause)
    return Result.fail(new Refused({ why: Why.Evaluation({ refusal }) }))
  }
  let nextState = state
  for (const [index, computedValue] of computed.entries()) {
    const write = transition.writes[index]!
    const { target } = write
    const variant = variantRefusal(state, target, computedValue, write.variant)
    if (Option.isSome(variant)) return Result.fail(variant.value)
    const writerHolds = write.holds ?? write.optionHold
    const value =
      computedValue === Absent
        ? computedValue
        : holdWrite(computedValue, readAt(target, nextState, false), nextState, writerHolds)
    if (Node.isRefusal(value)) {
      return Result.fail(new Refused({ why: Why.Evaluation({ refusal: value }) }))
    }
    const written = writeAt(nextState, target, value)
    if (Result.isFailure(written)) return Result.fail(written.failure)
    if (onWrite !== undefined && !Object.is(nextState, written.success))
      onWrite(write, nextState, written.success)
    nextState = written.success
  }
  return Result.succeed({ state: nextState, emitted })
}

/** The tag the union at `at` holds in `before`; none where the union holds no value, which `writeAt` refuses. */
const heldTag = (before: unknown, { at, tag }: TagWrite): Option.Option<unknown> =>
  Option.flatMap(readAt(at, before, false), union =>
    union === null || union === undefined
      ? Option.none()
      : Option.some(
          typeof union === 'object' && Object.hasOwn(union, tag)
            ? (union as Readonly<Record<string, unknown>>)[tag]
            : undefined,
        ),
  )

/**
 * The refusal of a write to `target` under a union whose member, in the state
 * `before` the step, does not declare the field written, or of `value`
 * written to the tag where it is not the tag held (`variantChecks`). A union
 * that holds no value is left to `writeAt`, which refuses that too.
 */
const variantRefusal = (
  before: unknown,
  target: ReadonlyArray<string>,
  value: unknown,
  walked: Result.Result<VariantWrite, string>,
): Option.Option<Refused> => {
  if (Result.isFailure(walked)) {
    return Option.some(new Refused({ why: Why.Unwritable({ target, detail: walked.failure }) }))
  }
  const { checks, tagWrite } = walked.success
  if (Option.isSome(tagWrite)) {
    const held = heldTag(before, tagWrite.value)
    if (Option.isSome(held) && !Object.is(held.value, value)) {
      return Option.some(
        new Refused({
          why: Why.Unwritable({
            target,
            detail: `changes the variant of "${Path.format(tagWrite.value.at)}" from ${formatValue(held.value)} to ${formatValue(value)}: write the whole value`,
          }),
        }),
      )
    }
  }
  for (const check of checks) {
    const { at, allowed } = check
    const held = heldTag(before, check)
    if (Option.isNone(held)) continue
    const variant = held.value
    if (allowed.some(each => Object.is(each, variant))) continue
    const owners =
      allowed.length === 0
        ? 'a field of no variant'
        : `a field of the variant${allowed.length > 1 ? 's' : ''} ${allowed.map(each => JSON.stringify(each)).join(', ')} only`
    return Option.some(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is ${owners}, and "${Path.format(at)}" holds the variant ${JSON.stringify(variant)}: write the whole value`,
        }),
      }),
    )
  }
  return Option.none()
}

/**
 * Store the value prepared by `holdWrite`. Writes inside an `Option` or
 * under a null or absent parent are refused because they require replacing
 * the parent. Null written onto an absent key leaves it absent, and an
 * opaque write's `Absent` deletes the key.
 */
const writeAt = <State>(
  state: State,
  target: ReadonlyArray<string>,
  value: unknown,
): Result.Result<State, Refused> => {
  const inside = target
    .slice(0, -1)
    .findIndex((_, index) =>
      Option.exists(readAt(target.slice(0, index + 1), state, false), held =>
        Option.isOption(held),
      ),
    )
  if (inside !== -1) {
    return Result.fail(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is inside the Option at "${Path.format(target.slice(0, inside + 1))}": write the whole value`,
        }),
      }),
    )
  }
  const missing = target.slice(0, -1).findIndex((_, index) => {
    const held = readAt(target.slice(0, index + 1), state, false)
    return Option.isNone(held) || held.value === null || held.value === undefined
  })
  if (missing !== -1) {
    return Result.fail(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is under "${Path.format(target.slice(0, missing + 1))}", which holds no value: write the whole value`,
        }),
      }),
    )
  }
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

/** `current` without the key at `target` from `index` on, copied along the spine; `writeAt` has checked every parent holds a record. */
const removeAt = (current: unknown, target: ReadonlyArray<string>, index: number): unknown => {
  const key = target[index]!
  if (isHeldList(current)) {
    const row = rowAtSegment(current, key)
    if (Option.isNone(row)) return current
    const idx = Number(key)
    const next =
      index === target.length - 1
        ? current.rebuild([
            ...current.toArray().slice(0, idx),
            ...current.toArray().slice(idx + 1),
          ])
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
