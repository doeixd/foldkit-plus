/**
 * Test vectors for a bundle: what a reader of `docs/bundles.md` must answer
 * for each call, worked out by the reference (`Expr.evalResult`,
 * `Transition.step`) from environments of the rule's own Schemas.
 */
import { isExpr, nodeOf } from './term.js'
import { Match, Option, Result, Schema } from 'effect'
import type {
  PortableBundle,
  PortableExprBundle,
  PortableSlot,
  PortableTransitionBundle,
} from './bundleSchema.js'
import { inadmissibleText } from './languageReadiness.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { readSegments } from './pathRead.js'
import { format, type Expr } from './path.js'
import { copying, isStop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { evaluateStep, Why, type SuppliedArgs } from './transitionRun.js'
import type { Transition, TransitionEnv } from './transitionShape.js'

/** A value a slot holds or a rule answers. */
export type Scalar = number | boolean | string

/** One emitted record: its tag, and its fields' values in the bundle's order. */
export interface EmittedRecord {
  readonly tag: string
  readonly fields: ReadonlyArray<Scalar | null>
}

/**
 * What a reader must answer for one call: an expression's `value` or the
 * reason it is `refused`; a step's `guard` not met (false or null, or
 * `refused` with the guard's refusal: a refused guard does not hold), its
 * `refused` evaluation of a write or an emit (or `unwritable` target), or `ok`
 * with each write's value and the records emitted; or `outsideProfile`, a call
 * the host refuses before running it.
 */
export type BundleOutcome =
  | { readonly value: Scalar | null }
  | { readonly refused: Node.Refusal['reason'] }
  | { readonly step: 'guard'; readonly refused?: Node.Refusal['reason'] }
  | {
      readonly step: 'refused'
      readonly reason: Node.Refusal['reason'] | 'unwritable' | 'invalid'
    }
  | {
      readonly step: 'ok'
      readonly writes: ReadonlyArray<Scalar | null>
      readonly emitted: ReadonlyArray<EmittedRecord>
    }
  | { readonly outsideProfile: string }

/** One call of a bundle: a value per slot, in slot order, and its answer. */
export interface BundleVector {
  readonly slots: ReadonlyArray<unknown>
  readonly expected: BundleOutcome
}

const isScalar = (value: unknown): value is Scalar | null =>
  value === null ||
  typeof value === 'boolean' ||
  typeof value === 'string' ||
  (typeof value === 'number' && Number.isFinite(value))

/**
 * Why a host refuses `value` in `slot` (`docs/bundles.md`, "Slots"): a value
 * of another kind, null where the slot is not nullable, an integer past the
 * safe range, text holding a NUL or a lone surrogate, or text outside its
 * `literals`. None where it fits.
 */
export const slotProblem = (slot: PortableSlot, value: unknown): Option.Option<string> => {
  const why = (detail: string) => Option.some(`${format(slot.path)}: ${detail}`)
  if (value === null)
    return slot.nullable ? Option.none() : why('null in a slot that is not nullable')
  switch (slot.kind) {
    case 'int':
      return Number.isSafeInteger(value)
        ? Option.none()
        : why(`${String(value)} is not a safe integer`)
    case 'bool':
      return typeof value === 'boolean' ? Option.none() : why(`${String(value)} is not a boolean`)
    case 'text': {
      if (typeof value !== 'string') return why(`${String(value)} is not text`)
      const inadmissible = inadmissibleText(value)
      if (inadmissible !== undefined) return why(inadmissible)
      return slot.literals === undefined || slot.literals.includes(value)
        ? Option.none()
        : why(`${JSON.stringify(value)} is not one of ${JSON.stringify(slot.literals)}`)
    }
  }
}

const scalar = (value: unknown, what: string): Scalar | null => {
  if (isScalar(value)) return value
  throw new Error(`[metakit] bundleVectors: ${what} is ${String(value)}, which no bundle can hold`)
}

/**
 * An environment read once, so the slots and the answer are of one reading. One
 * that no copy rebuilds is read in place: a step refuses it, and gives why.
 */
const ownEnvironment = (given: unknown): unknown => {
  const copy = copyUnder(Schema.Unknown.ast, given, undefined, copying())
  return isStop(copy) ? given : copy
}

/** The slots' values read from `env` as evaluation reads a path, or the first a host refuses. */
const readSlots = (bundle: PortableBundle, env: unknown) => {
  const slots = bundle.slots.map(slot => readSegments(env, slot.path))
  const problem = Option.firstSomeOf(bundle.slots.map((slot, i) => slotProblem(slot, slots[i])))
  return { slots, problem }
}

const recordOf = (record: unknown): EmittedRecord => {
  const entries = typeof record === 'object' && record !== null ? Object.entries(record) : []
  const tag = entries.find(([key]) => key === '_tag')?.[1]
  if (typeof tag !== 'string') throw new Error('[metakit] bundleVectors: a record with no tag')
  return {
    tag,
    fields: entries
      .filter(([key]) => key !== '_tag')
      .map(([key, value]) => scalar(value, `field ${key}`)),
  }
}

/**
 * The vector of each environment for `rule` and its `bundle` (from
 * `Artifact.encodeExprBundle` or `encodeTransitionBundle`): the slots read
 * from the environment as evaluation reads a path, and the reference's answer.
 * Give each environment as values of the rule's Schemas (`{ state, input,
 * supplied }` for a transition), so the step's input check sees a real input;
 * a slot value the host refuses (a NUL) answers `outsideProfile` before the
 * rule runs. A lone surrogate is read as U+FFFD, as evaluation reads it, so no
 * vector holds one: write the call a host refuses with `slotProblem`. A step
 * refused for its input or supplied value answers `outsideProfile` too.
 */
export function bundleVectors<Env>(
  rule: Expr<Env, unknown>,
  bundle: PortableExprBundle,
  environments: ReadonlyArray<Env>,
): ReadonlyArray<BundleVector>
export function bundleVectors<State, Input, Emit, Supplied>(
  rule: Transition<State, Input, Emit, Supplied>,
  bundle: PortableTransitionBundle,
  environments: ReadonlyArray<TransitionEnv<State, Input, Supplied>>,
): ReadonlyArray<BundleVector>
export function bundleVectors(
  rule: Expr<unknown, unknown> | Transition<unknown, unknown, unknown, unknown>,
  bundle: PortableBundle,
  environments: ReadonlyArray<unknown>,
): ReadonlyArray<BundleVector> {
  return environments.map(given => {
    const env = ownEnvironment(given)
    const { slots, problem } = readSlots(bundle, env)
    const expected = Option.match(problem, {
      onSome: (why): BundleOutcome => ({ outsideProfile: why }),
      onNone: () =>
        isExpr(rule) ? exprOutcome(rule, env) : stepOutcome(rule, writesOf(bundle), env),
    })
    return { slots, expected }
  })
}

const exprOutcome = (rule: Expr<unknown, unknown>, env: unknown): BundleOutcome => {
  const answer = evalNode(nodeOf(rule), env)
  return Node.isRefusal(answer)
    ? { refused: answer.reason }
    : { value: scalar(answer, 'the value') }
}

const writesOf = (bundle: PortableBundle) =>
  Match.valueTags(bundle, {
    Expr: () => [],
    Transition: ({ writes }) => writes.map(write => write.target),
  })

const stepOutcome = (
  rule: Transition<unknown, unknown, unknown, unknown>,
  targets: ReadonlyArray<ReadonlyArray<string>>,
  env: unknown,
): BundleOutcome => {
  const at = (key: string) => readSegments(env, [key])
  const supplied: SuppliedArgs<unknown> = [at('supplied')]
  const result = evaluateStep(rule, at('state'), at('input'), supplied)
  return Result.match(result, {
    onSuccess: ({ state, emitted }): BundleOutcome => ({
      step: 'ok',
      writes: targets.map(target =>
        scalar(readSegments(state, target), `the write to ${format(target)}`),
      ),
      emitted: emitted.map(recordOf),
    }),
    onFailure: ({ why }) =>
      Why.$match(why, {
        Input: (): BundleOutcome => ({ outsideProfile: 'the input is not a value of its Schema' }),
        Supplied: (): BundleOutcome => ({
          outsideProfile: 'a supplied value is not a value of its Schema',
        }),
        State: (): BundleOutcome => ({
          outsideProfile: 'the state is not a value of its Schema',
        }),
        UnknownMessage: ({ tag }): BundleOutcome => ({
          outsideProfile: `unknown message "${tag}"`,
        }),
        Guard: (): BundleOutcome => ({ step: 'guard' }),
        GuardRefused: ({ refusal }): BundleOutcome => ({ step: 'guard', refused: refusal.reason }),
        Evaluation: ({ refusal }): BundleOutcome => ({ step: 'refused', reason: refusal.reason }),
        Unwritable: (): BundleOutcome => ({ step: 'refused', reason: 'unwritable' }),
        Invalid: (): BundleOutcome => ({ step: 'refused', reason: 'invalid' }),
        // The profile admits no callback, so no portable call suspends: local conformance holds this.
        // A bundle's values are plain data, which a copy always rebuilds.
        Unreadable: (): BundleOutcome => ({
          outsideProfile: 'a value no check can read',
        }),
        Unavailable: (): BundleOutcome => ({
          outsideProfile: 'a check could not finish synchronously',
        }),
        // Only an observed step refuses so, and a bundle's step observes nothing.
        Unobservable: (): BundleOutcome => ({
          outsideProfile: 'a written value cannot be observed',
        }),
      }),
  })
}
