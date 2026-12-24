/**
 * A transition's step over any evaluation: `stepWith` asks the evaluator it
 * is handed for the guard, the written values and the emitted records, and
 * writes them into the state; `Refused` says why it could not. It imports no
 * reader: `Transition.step` hands it evaluation, and a lifted child's opaque
 * term hands it the evaluator of whichever reader runs the term.
 */
import { Data, Option, Result } from 'effect'
import { beforeOf, refusesNull } from './absenceWrite.js'
import { Absent } from './absent.js'
import { admittedBy } from './acceptedBy.js'
import { illTyped, isRefusal, type Refusal } from './nodeOps.js'
import type { Evaluate, Node, OpaqueGives } from './nodeTree.js'
import { removeAt } from './pathRemove.js'
import { format, readAt, setAt } from './pathStore.js'
import { add, append, concat, put, same, type Scratch, scratch } from './platform.js'
import { formatPlace, type Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import { ownTransition } from './transitionMade.js'
import type {
  Accepts,
  Keeps,
  Transition,
  TransitionEnv,
  TransitionWrite,
  WriteEquation,
} from './transitionShape.js'
import type { WholeFailure } from './wholeCheck.js'
import { beforeWrite, holdWrite } from './writeHoldRun.js'
import { insideOptionProblem, missingParentProblem, variantProblem } from './writeStepChecks.js'
import { type CheckingStage, StepOrder, WriteOrder } from './writeStepOrder.js'
import type { Authentic } from './made.js'

/**
 * What made a place owe the check that failed there: the first listed write
 * that reaches it (`target` as the transition lists it), or, where no write
 * does, the selection of the Schema's place.
 */
export type Origin = Data.TaggedEnum<{
  Write: { readonly target: ReadonlyArray<string> }
  Selection: { readonly place: ReadonlyArray<Segment> }
}>

export const Origin = /* @__PURE__ */ Data.taggedEnum<Origin>()

/** The reason a transition could not run or a machine could not dispatch its message. */
export type Why = Data.TaggedEnum<{
  Input: {}
  Supplied: {}
  /** The state the step was given is not a value of a Schema the step keeps, at the stored place `at`: the caller's fault, never the transition's. */
  State: { readonly at: ReadonlyArray<Segment> }
  UnknownMessage: { readonly tag: string }
  Guard: { readonly answer: false | null }
  GuardRefused: { readonly refusal: Refusal }
  Evaluation: { readonly refusal: Refusal }
  Unwritable: { readonly target: ReadonlyArray<string>; readonly detail: string }
  /** The next state is not a value of a Schema the step keeps, at the stored place `at`. */
  Invalid: { readonly origin: Origin; readonly at: ReadonlyArray<Segment> }
  /** The value a stage checks holds, at `at`, `kind`: a value no copy can rebuild (a function, an `Error`, an instance of a class its Schema does not declare), which a state never holds. */
  Unreadable: {
    readonly stage: CheckingStage
    readonly at: ReadonlyArray<Segment>
    readonly kind: string
  }
  /** A check the stage runs could not finish synchronously; `at` is the place it ran at (the root for `Input` and `Supplied`). */
  Unavailable: { readonly stage: CheckingStage; readonly at: ReadonlyArray<Segment> }
  /** An observed step wrote a value at `at` an observed write cannot carry exactly (`Machine.stepObserved`). */
  Unobservable: { readonly at: ReadonlyArray<Segment> }
}>

export const Why = Data.taggedEnum<Why>()

/** What each checking stage checks, as a reason names it. */
const checked: Readonly<Record<CheckingStage, string>> = {
  Input: 'input',
  Supplied: 'supplied values',
  State: 'state',
  Written: 'next state',
}

let refusedBrand!: (value: unknown) => value is Refused // state: the brand check, set once by the class's static block

/** A failed step or dispatch. Match on `why` for the cause, or read `reason` for its text. */
export class Refused extends Data.TaggedError('Refused')<{
  readonly why: Why
}> {
  get reason(): string {
    return Why.$match(this.why, {
      Input: () => 'the input is not a value of its Schema',
      Supplied: () => 'a supplied value is not a value of its Schema',
      State: ({ at }) => `the state is not a value of its Schema at ${formatPlace(at)}`,
      UnknownMessage: ({ tag }) => `unknown message "${tag}"`,
      Guard: () => 'transition guard evaluated to false',
      GuardRefused: () => 'transition guard evaluated to false',
      Evaluation: ({ refusal }) => `evaluation refused: ${refusal.message}`,
      Unwritable: ({ target, detail }) => `"${format(target)}" ${detail}`,
      Invalid: ({ at }) => `the next state is not a value of its Schema at ${formatPlace(at)}`,
      Unreadable: ({ stage, at, kind }) =>
        `the ${checked[stage]} holds ${kind} at ${formatPlace(at)}, which no check can read as a value`,
      Unavailable: ({ stage, at }) =>
        `a check of the ${checked[stage]} could not finish synchronously at ${formatPlace(at)}`,
      Unobservable: ({ at }) =>
        `the value written at ${formatPlace(at)} cannot be observed: an observed write carries JSON values, and keyed lists, sets and Options only where the state Schema declares them`,
    })
  }

  override get message(): string {
    return this.reason
  }

  // Its brand, which no `Symbol.hasInstance`, prototype or proxy answers for.
  readonly #refused = true

  static {
    refusedBrand = (value: unknown): value is Refused =>
      typeof value === 'object' && value !== null && #refused in value
  }
}

// A caller reaches the class as a refusal's `constructor`: nothing it holds may change.
Object.freeze(Refused) // at load
Object.freeze(Refused.prototype) // at load

/** Whether `value` is a refusal this class made, by its private brand. */
export const isRefused = (value: unknown): value is Refused => refusedBrand(value)

export type StepResult<State, Emit> = {
  readonly state: State
  readonly emitted: ReadonlyArray<Emit>
}

/**
 * `Transition.step` with every term read by `evaluate`, calling `onWrite`
 * for each write that changed the state. An opaque term that steps a
 * transition (as `Machine.each` steps a child) hands it the `evaluate` its
 * own `run` was handed, so the step is read by whichever reader runs the term.
 * The state, the input and the supplied values are each read once, by the
 * copy their stage makes, and every later stage reads the copies: a throw
 * while one is read (a proxy's trap, a getter) refuses it, and nothing the
 * caller built is read after. A throw from code the definition holds (an
 * opaque term's `run`, a contract MetaKit enforces by throwing) is thrown on.
 */
export const stepWith = <State, Input, Emit, Supplied>(
  evaluate: Evaluate,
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
  const notices = onWrite === undefined ? undefined : scratch<Notice<State, Input, Supplied>>()
  const result = stages(evaluate, ownTransition(transition), state, input, supplied, notices)
  // `onWrite` hears of a write only once the whole step has passed `Written`.
  if (onWrite !== undefined && notices !== undefined && Result.isSuccess(result))
    for (let at = 0; at < notices.length; at++) {
      const { write, before, after } = notices[at]!
      onWrite(write, before, after)
    }
  return result
}

/** `stepWith`'s stages: each write that changed the state is added to `notices`, where given. */
const stages = <State, Input, Emit, Supplied>(
  evaluate: Evaluate,
  transition: Authentic<Transition<State, Input, Emit, Supplied>>,
  state: State,
  input: Input,
  supplied: Supplied | undefined,
  notices: Scratch<Notice<State, Input, Supplied>> | undefined,
): Result.Result<StepResult<State, Emit>, Refused> => {
  const given = supplied ?? ({} as Supplied)
  // The input and supplied values are read from the copies their checks make, once they are checked.
  let env: TransitionEnv<State, Input, Supplied> = { state, input, supplied: given }
  const refusals = scratch<Refusal>()
  const valueOf = (node: Node, takes?: OpaqueGives['kind']): unknown => {
    const value = evaluate(node, env, takes)
    if (isRefusal(value)) add(refusals, value)
    return value
  }
  const computed = scratch<unknown>()
  const emitted: Array<Emit> = []
  // The state every stage after `State` reads: the copy it made, or as given where no Schema is kept.
  let read = state
  let nextState = state
  for (let each = 0; each < StepOrder.length; each++) {
    const stage = StepOrder[each]!
    switch (stage) {
      case 'Input': {
        const admitted = admission(transition, stage, env.input)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)
        // cast: the copy the input's whole check made, of the input's type
        env = { ...env, input: admitted.success as Input }
        break
      }
      case 'Supplied': {
        const admitted = admission(transition, stage, env.supplied)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)
        // cast: the copy the supplied values' whole check made, of their type
        env = { ...env, supplied: admitted.success as Supplied }
        break
      }
      case 'State': {
        // Only a transition constructed without any state stage skips copying and checking state.
        if (Option.isNone(transition.keeps.written)) break
        const copied = transition.keeps.written.value.copy(state)
        if (Result.isFailure(copied)) return Result.fail(copied.failure)
        // cast: the copy of the state, read once, of the state's type
        read = copied.success as State
        nextState = read
        env = { ...env, state: read }
        break
      }
      case 'Guard': {
        const { when } = transition
        const refused = guardRefusal(evaluate(when.node, env))
        if (refused !== undefined) return Result.fail(refused)
        break
      }
      case 'WriteValues': {
        const { writes } = transition
        for (let at = 0; at < writes.length; at++) {
          add(computed, valueOf(writes[at]!.value.node, 'state'))
        }
        break
      }
      case 'EmitValues': {
        const { emits } = transition
        for (let at = 0; at < emits.length; at++) {
          const entry = emits[at]!
          const fires = Option.isNone(entry.when) ? true : valueOf(entry.when.value)
          if (fires !== true) continue
          const record: Record<string, unknown> = { _tag: entry.tag }
          for (let field = 0; field < entry.fields.length; field++) {
            const named = entry.fields[field]!
            put(record, named[0], valueOf(named[1]))
          }
          // cast: an emitted record is its tag and the values of the fields its entry names
          append(emitted, record as Emit)
        }
        break
      }
      case 'Writes': {
        // A value refused, the first refusal refuses the step and no write is made.
        const refusal = refusals[0]
        if (refusal !== undefined) {
          if (isRefused(refusal.cause)) return Result.fail(refusal.cause)
          return Result.fail(new Refused({ why: Why.Evaluation({ refusal }) }))
        }
        for (let index = 0; index < computed.length; index++) {
          const write = transition.writes[index]!
          const written = writeOne(
            read,
            nextState,
            write,
            computed[index],
            write.value.node,
            transition.keeps.owners,
          )
          if (Result.isFailure(written)) return Result.fail(written.failure)
          if (notices !== undefined && !same(nextState, written.success))
            add(notices, { write, before: nextState, after: written.success })
          nextState = written.success
        }
        break
      }
      case 'Written': {
        // The stage hands back the state given where no write changed its copy, checked again
        // where a part of it may have changed in place.
        if (Option.isNone(transition.keeps.written)) break
        const checked = transition.keeps.written.value.check(
          read,
          nextState,
          transition.writes,
          state,
        )
        if (Result.isFailure(checked)) return Result.fail(checked.failure)
        // cast: the copy the checks made of the next state, which they found a value of its Schema
        nextState = checked.success as State
        break
      }
      default:
        return stage satisfies never
    }
  }
  return Result.succeed({ state: nextState, emitted })
}

/** A write that changed the state, which `onWrite` hears of once the step has passed. */
interface Notice<State, Input, Supplied> {
  readonly write: WriteEquation<State, Input, unknown, Supplied>
  readonly before: State
  readonly after: State
}

/** The checks a transition's input and supplied values pass before its step reads them. */
interface Admitting {
  readonly keeps: Pick<Keeps, 'input' | 'supplied'>
  readonly accepts: Accepts
}

/**
 * An input or supplied value as `transition`'s step reads it, or its
 * refusal: by its whole check (from a live Schema or a loaded definition's
 * recorded check) where the transition keeps one, which gives the copy it
 * checked, then by every check it `accepts` one by. Where no whole check is
 * kept, those read the value as given, and a read that throws refuses the
 * step as `Unreadable` at `stage`.
 */
export const admission = (
  transition: Authentic<Admitting>,
  stage: 'Input' | 'Supplied',
  value: unknown,
): Result.Result<unknown, Refused> => {
  const part = stage === 'Input' ? 'input' : 'supplied'
  const refused = stage === 'Input' ? Why.Input() : Why.Supplied()
  const whole = transition.keeps[part]
  let read = value
  if (Option.isSome(whole)) {
    const checked = whole.value(value)
    if (Result.isFailure(checked)) {
      return Result.fail(new Refused({ why: whyOf(checked.failure, stage, [], () => refused) }))
    }
    read = checked.success
  }
  let admitted: boolean
  try {
    admitted = admittedBy(transition.accepts[part], read)
  } catch {
    return Result.fail(new Refused({ why: unreadable(stage) }))
  }
  return admitted ? Result.succeed(read) : Result.fail(new Refused({ why: refused }))
}

/** `admission` as `./build` publishes it: of any transition, refused where this copy of MetaKit did not build it. */
export const askedAdmission = (
  transition: Admitting,
  stage: 'Input' | 'Supplied',
  value: unknown,
): Result.Result<unknown, Refused> => admission(ownTransition(transition), stage, value)

/** The reason a value whose reading throws gives at `stage`. */
export const unreadable = (stage: CheckingStage): Why =>
  Why.Unreadable({ stage, at: [], kind: 'a value whose reading throws' })

/** The reason a whole check's failure gives: `Unavailable` at `place`, or the stage's own refusal of `at`. */
export const whyOf = (
  failure: WholeFailure,
  stage: CheckingStage,
  place: ReadonlyArray<Segment>,
  invalid: (at: ReadonlyArray<Segment>) => Why,
): Why => {
  switch (failure._tag) {
    case 'Invalid':
      return invalid(concat(place, failure.at))
    case 'Unreadable':
      return Why.Unreadable({ stage, at: concat(place, failure.at), kind: failure.kind })
    case 'Unavailable':
      return Why.Unavailable({ stage, at: place })
    default:
      return failure satisfies never
  }
}

/**
 * The refusal of a guard's answer that is not exactly `true`; undefined for
 * `true`. No `Option`: Effect's shared `none` is no value of MetaKit's.
 */
const guardRefusal = (answer: unknown): Refused | undefined => {
  if (answer === true) return undefined
  if (answer === false || answer === null || answer === undefined) {
    return new Refused({ why: Why.Guard({ answer: answer ?? null }) })
  }
  if (isRefusal(answer) && isRefused(answer.cause)) return answer.cause
  const refusal = isRefusal(answer) ? answer : illTyped('transition guard', 'a boolean', answer)
  return new Refused({ why: Why.GuardRefused({ refusal }) })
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
  node: Node,
  owners: Keeps['owners'],
): Result.Result<State, Refused> => {
  const { target } = write
  let value = computedValue
  let next = current
  for (let each = 0; each < WriteOrder.length; each++) {
    const stage = WriteOrder[each]!
    switch (stage) {
      case 'Variant': {
        const variant = unwritable(target, variantProblem(before, computedValue, write.variant))
        if (Option.isSome(variant)) return Result.fail(variant.value)
        break
      }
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
      case 'Hold':
        if (value !== Absent) {
          const plan = write.holds ?? write.optionHold
          const before = beforeWrite(node, value, beforeOf(readAt(target, current)), plan)
          value = holdWrite(value, before, current, plan, target, owners)
          if (isRefusal(value)) {
            return Result.fail(new Refused({ why: holdRefusal(value, current, target) }))
          }
        }
        break
      case 'Mutate': {
        const put = putAt(current, target, value)
        if (Result.isFailure(put)) return put
        next = put.success
        break
      }
      default:
        return stage satisfies never
    }
  }
  return Result.succeed(next)
}

/**
 * Why a write's hold refused: a `null` its place holds no absence for leaves
 * a state that is no value of its Schema there, owed by the write (`Invalid`
 * at its stored place in `state`); any other refusal is `Evaluation`.
 */
const holdRefusal = (refusal: Refusal, state: unknown, target: ReadonlyArray<string>): Why =>
  refusesNull(refusal)
    ? Why.Invalid({ origin: Origin.Write({ target }), at: storedPlace(state, target) })
    : Why.Evaluation({ refusal })

/** A write check's problem with `target`, as the step's refusal. */
const unwritable = (
  target: ReadonlyArray<string>,
  problem: Option.Option<string>,
): Option.Option<Refused> =>
  Option.map(problem, detail => new Refused({ why: Why.Unwritable({ target, detail }) }))

/**
 * Store the value prepared by `holdWrite`, once `target`'s parents are
 * checked. `Absent` deletes the key: an opaque write's, or a null's that is
 * stored as a key left out.
 */
const putAt = <State>(
  state: State,
  target: ReadonlyArray<string>,
  value: unknown,
): Result.Result<State, Refused> => {
  if (value === Absent && Option.isNone(readAt(target, state))) {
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
    if (isRefusal(err)) {
      return Result.fail(new Refused({ why: Why.Evaluation({ refusal: err }) }))
    }
    throw err
  }
}
