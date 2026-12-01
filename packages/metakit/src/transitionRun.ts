/**
 * Running a transition: `step` evaluates its guard, writes and emitted
 * records against a state, and `Refused` says why it could not.
 */
import { Data, Option, Result, Schema } from 'effect'
import { Absent } from './absent.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { formatValue } from './ops/format.js'
import * as Path from './path.js'
import type { ReaderOptions } from './expr.js'
import type { Transition, TransitionEnv, WriteEquation } from './transitionShape.js'
import { variantChecks, type TagWrite, type VariantWrite } from './variantWrite.js'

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

/** What `step` takes for a transition's supplied values: nothing for one that declares none. */
export type SuppliedArgs<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: NoInfer<Supplied> | undefined, options?: ReaderOptions]
  : [supplied: NoInfer<Supplied>, options?: ReaderOptions]

const acceptors = new WeakMap<Schema.Top, (value: unknown) => boolean>() // state: memoises one pure function per Schema, weakly held; the same Schema gives the same answer whoever asks, so a second copy only builds its own

/** Whether a value is one of `schema`'s type, with the check built once per Schema. */
const accepts = (schema: Schema.Top): ((value: unknown) => boolean) => {
  let accept = acceptors.get(schema)
  if (accept === undefined) {
    accept = Schema.is(schema)
    acceptors.set(schema, accept)
  }
  return accept
}

export type StepResult<State, Emit> = {
  readonly state: State
  readonly emitted: ReadonlyArray<Emit>
}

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
  const given = supplied ?? ({} as Supplied)
  const env: TransitionEnv<State, Input, Supplied> = { state, input, supplied: given }
  if (Option.isSome(transition.inputSchema) && !accepts(transition.inputSchema.value)(input)) {
    return Result.fail(new Refused({ why: Why.Input() }))
  }
  if (
    Option.isSome(transition.suppliedSchema) &&
    !accepts(transition.suppliedSchema.value)(given)
  ) {
    return Result.fail(new Refused({ why: Why.Supplied() }))
  }
  const answer = evalNode(transition.when.node, env, options?.foreign)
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
    const value = evalNode(node, env, options?.foreign)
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
  const variants = variantsOf(transition)
  let nextState = state
  for (const [index, value] of computed.entries()) {
    const write = transition.writes[index]!
    const { target } = write
    const variant = variantRefusal(state, target, value, variants[index]!)
    if (Option.isSome(variant)) return Result.fail(variant.value)
    const written = writeAt(nextState, target, value)
    if (Result.isFailure(written)) return Result.fail(written.failure)
    if (onWrite !== undefined && !Object.is(nextState, written.success))
      onWrite(write, nextState, written.success)
    nextState = written.success
  }
  return Result.succeed({ state: nextState, emitted })
}

type Variants = ReadonlyArray<Result.Result<VariantWrite, string>>

const variantMemo = new WeakMap<object, Variants>() // state: memoises what one immutable transition's writes pass through, weakly held; a second copy only computes its own

/** For each write of `transition`, the unions of its state Schema it passes through (`variantChecks`); none without a state Schema. */
const variantsOf = (transition: {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
}): Variants => {
  let known = variantMemo.get(transition)
  if (known === undefined) {
    known = transition.writes.map(({ target }) =>
      Option.match(transition.stateSchema, {
        onNone: () => Result.succeed({ checks: [], tagWrite: Option.none() }),
        onSome: schema => variantChecks(schema.ast, target),
      }),
    )
    variantMemo.set(transition, known)
  }
  return known
}

/** The tag the union at `at` holds in `before`; none where the union holds no value, which `writeAt` refuses. */
const heldTag = (before: unknown, { at, tag }: TagWrite): Option.Option<unknown> =>
  Option.flatMap(Path.get(Path.make<unknown, unknown>(at), before), union =>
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
 * `state` with `value` at `target`. Where the field holds an `Option`, the
 * value is stored as `Option.some(value)`, and null as `Option.none()`; one
 * that reads as the value already leaves `state` as it was. A write inside
 * an `Option` is refused: it has no field to write until it holds a value. A
 * write under a null or absent parent is refused too, so it never invents a
 * partial struct. Null written onto an absent key leaves it absent, as it
 * reads null already, and an opaque write's `Absent` deletes the key.
 */
const writeAt = <State>(
  state: State,
  target: ReadonlyArray<string>,
  value: unknown,
): Result.Result<State, Refused> => {
  const inside = target
    .slice(0, -1)
    .findIndex((_, index) =>
      Option.exists(Path.get(Path.make<State, unknown>(target.slice(0, index + 1)), state), held =>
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
    const held = Path.get(Path.make<State, unknown>(target.slice(0, index + 1)), state)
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
  const path = Path.make<State, unknown>(target)
  const held = Path.get(path, state)
  // An absent key reads as null, so null written onto one, or a deletion, leaves it absent.
  if (Option.isNone(held) && (value === null || value === Absent)) return Result.succeed(state)
  // cast: removeAt copies the state's own shape, less one key
  if (value === Absent) return Result.succeed(removeAt(state, target, 0) as State)
  if (Option.isNone(held) || !Option.isOption(held.value)) {
    return Result.succeed(Path.set(path, state, value))
  }
  if (Object.is(Path.readable(held.value), value)) return Result.succeed(state)
  return Result.succeed(Path.set(path, state, value === null ? Option.none() : Option.some(value)))
}

/** `current` without the key at `target` from `index` on, copied along the spine; `writeAt` has checked every parent holds a record. */
const removeAt = (current: unknown, target: ReadonlyArray<string>, index: number): unknown => {
  const key = target[index]!
  const record = current as Readonly<Record<string, unknown>>
  if (index === target.length - 1) {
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
