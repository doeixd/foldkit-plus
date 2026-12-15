/**
 * Tier 3 synchronous static checker over intervals and a Zone (difference
 * bounds), with case splits on `bool.or`, `If` and `Match`.
 *
 * It decides the value evaluation gives, under evaluation's own rule: an
 * operator over a null operand is null, an absent key reads as null, and
 * arithmetic past the safe range is refused. A verdict of `True` says the
 * goal evaluates to true in every environment the Schemas and hypotheses
 * allow. A public `False` requires a counterexample replayed through the
 * reference evaluator. A universal refutation over the approximation alone
 * leaves the public verdict `Unknown`.
 */
import { Option, Schema } from 'effect'
import type * as Expr from '../expr.js'
import * as Node from '../node.js'
import type { Transition, TransitionEnv } from '../transition.js'
import type * as Verdict from '../verdict.js'
import { fieldsOf } from './fields.js'
import { normalize } from './normalize.js'
import {
  goalCounterexample,
  invariantCounterexample,
  replayFalse,
  transitionCounterexample,
} from './replay.js'
import { AbstractState } from './state.js'
import {
  afterWritesRead,
  checkTransitionGaps,
  rulesUnder,
  stepState,
  unlessDropped,
} from './stepCheck.js'
import { proved, provedVacuously } from './support.js'

// The published face: what a caller asks. MetaKit's own readers take the rest from `readers.ts`.
export { facts } from './factSource.js'
export type { FactsOptions, SlicedFactsOptions } from './factSource.js'
export { fieldsOf } from './fields.js'
export type { FieldInfo, FieldKind } from './fields.js'
export type { Slice } from './unordered.js'

/** Tier 3 synchronous check: does `schema` entail `goal`? */
export const checkInvariant = <S extends Schema.Top>(
  schema: S,
  goal: Expr.Expr<S['Type'], boolean | null>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<never> => {
  const fields = fieldsOf([[[], schema]])
  const invariants = rulesUnder(schema, []).map(normalize)
  const target = normalize(goal.node)
  const state = new AbstractState([...invariants, target], fields, undefined, options)
  for (const inv of invariants) state.assume(inv)
  return replayFalse(unlessDropped(state, state.entails(target)), () =>
    invariantCounterexample(state, schema, goal.node),
  )
}

/** The environment a goal of `checkGoal` reads: a step's, and the state it leaves as `next`. */
export interface GoalEnv<State, Input, Supplied> extends TransitionEnv<State, Input, Supplied> {
  readonly next: State
}

/**
 * Tier 3 synchronous check of one goal about one step of `transition`: in
 * every step from a state `stateSchema` admits, with the input and supplied
 * values their Schemas admit, where the guard and each of `assume` hold, does
 * `goal` hold? `goal` reads the state before as `state` and the state the
 * writes leave as `next`.
 */
export const checkGoal = <S extends Schema.Top, I, Emit, Sup>(
  stateSchema: S,
  transition: Transition<S['Type'], I, Emit, Sup>,
  options: Expr.ReaderOptions & {
    readonly assume?: ReadonlyArray<Expr.Expr<TransitionEnv<S['Type'], I, Sup>, boolean | null>>
    readonly goal: Expr.Expr<GoalEnv<S['Type'], I, Sup>, boolean | null>
  },
): Verdict.Verdict<never> => {
  const assume = (options.assume ?? []).map(each => each.node)
  const { state, postGoals, reachable } = stepState(
    stateSchema,
    transition,
    assume,
    writes => [
      Node.substitutePaths(options.goal.node, segments =>
        segments[0] === 'next'
          ? Option.some(
              afterWritesRead(
                Node.Path({ segments: ['state', ...segments.slice(1)], ast: Option.none() }),
                writes,
              ),
            )
          : Option.none(),
      ),
    ],
    options,
  )
  const verdict = reachable
    ? unlessDropped(state, state.entails(postGoals[0]!))
    : provedVacuously('zone')
  return replayFalse(verdict, () =>
    goalCounterexample(state, stateSchema, transition, assume, options.goal.node),
  )
}

/**
 * Tier 3 synchronous check: does `transition` leave a state `stateSchema`
 * admits? Every rule on the Schema must hold of the state after the writes,
 * and every written value must be one its field's Schema takes: its type, its
 * bounds, whether it is an integer or finite, a literal of its enumeration,
 * or null. A check it cannot read on what a write changes, a union member it
 * cannot match, and a finite field written from a number that may not be
 * finite each leave it `Unknown`, naming the check or the source.
 */
export const checkTransition = <S extends Schema.Top, I, Emit, Sup>(
  stateSchema: S,
  transition: Transition<S['Type'], I, Emit, Sup>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<never> => {
  const { verdict, state } = checkTransitionGaps(stateSchema, transition, options)
  return replayFalse(verdict, () => transitionCounterexample(state, stateSchema, transition))
}
