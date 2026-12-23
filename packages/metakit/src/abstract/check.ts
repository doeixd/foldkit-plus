/**
 * Tier 3 synchronous static checker over intervals and a Zone (difference
 * bounds), with case splits on `bool.or`, `If` and `Match`.
 *
 * It decides the value evaluation gives, under evaluation's own rule: an
 * operator over a null operand is null, an absent key reads as null, and
 * arithmetic past the safe range is refused. A verdict of `True` says the
 * goal evaluates to true in every environment the Schemas and hypotheses
 * allow. A public `False` requires a counterexample replayed through the
 * reference evaluator, and carries it as its witness, each value named by
 * its path as the solver names a model's. A universal refutation over the approximation alone
 * leaves the public verdict `Unknown`.
 */
import { Option, Schema } from 'effect'
import type * as Expr from '../expr.js'
import * as Node from '../node.js'
import { assumedNodes, givenOption, orThrow, readerOptions } from '../optionReads.js'
import type { Transition, TransitionEnv } from '../transition.js'
import * as Verdict from '../verdict.js'
import { goalNode, invariantUnder } from './invariant.js'
import {
  goalCounterexample,
  replayCandidate,
  replayFalse,
  transitionCounterexample,
  type Witness,
} from './replay.js'
import { afterWritesRead, checkTransitionGaps, stepState, unlessDropped } from './stepCheck.js'
import { provedVacuously, rerooted } from './support.js'
import { ownTransition } from '../transitionMade.js'

// The published face: what a caller asks. MetaKit's own readers take the rest from `readers.ts`.
/** The state and input a `False` replayed: the counterexample it carries. */
export type { Witness }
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
): Verdict.Verdict<Witness> => invariantUnder(schema, goal, [], readerOptions(options))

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
): Verdict.Verdict<Witness> => {
  const own = ownTransition(transition)
  const asked = readerOptions(options)
  const goal = goalNode(orThrow(givenOption(options, 'goal', 'the goal')).value)
  const assume = assumedNodes(options)
  const { state, perWriteParents, postGoals, reachable } = stepState(
    stateSchema,
    own,
    assume,
    writes => [
      Node.mapPaths(goal, path =>
        path.segments[0] === 'next' ? afterWritesRead(rerooted(path, 'state'), writes) : path,
      ),
    ],
    asked,
  )
  // `checkGoal` reads `next`, which is reached only when every write passes its structural checks.
  let reached = reachable
  for (const parents of perWriteParents) {
    if (!reached) break
    if (parents.length === 0) continue
    for (const parent of parents) state.assume(parent)
    reached = state.propagate()
  }
  const verdict = reached
    ? unlessDropped(state, state.entails(postGoals[0]!))
    : provedVacuously('zone')
  return replayFalse(verdict, () => goalCounterexample(state, stateSchema, own, assume, goal))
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
): Verdict.Verdict<Witness> => {
  const own = ownTransition(transition)
  const { verdict, state, breakingBranches } = checkTransitionGaps(
    stateSchema,
    own,
    [],
    readerOptions(options),
  )
  if (Verdict.isUnknown(verdict) && breakingBranches.length > 0) {
    return replayCandidate(verdict, () => {
      for (const branch of breakingBranches) {
        const found = transitionCounterexample(branch, stateSchema, own)
        if (Option.isSome(found)) return found
      }
      return Option.none()
    })
  }
  return replayFalse(verdict, () => transitionCounterexample(state, stateSchema, own))
}
