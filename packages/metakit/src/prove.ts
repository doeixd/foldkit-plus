/**
 * Dev-only prover (`@doeixd/metakit/prove`): the synchronous Interval and Zone checks
 * first, then the Z3 solver for what they leave undecided.
 *
 * The solver reads an expression as evaluation does: every term is a value
 * and whether it is null, an operator over a null operand is null, `and` and
 * `or` are Kleene, and a rule holds only where it is true. Text and arrays
 * are not modelled beyond their length and count, so a goal that rests on
 * more is undecided. Whatever the solver assigns is replayed through the
 * Schemas and the evaluator before it is called a counterexample.
 */
import { Effect, Result, Schema } from 'effect'
import * as AbstractCheck from './abstract/check.js'
import * as Expr from './expr.js'
import { beforeSolver, refute, SolverUnavailableError, type Proof } from './prove/solve.js'
import { proveTransition } from './prove/transition.js'
import { holdsOf } from './prove/witness.js'
import type * as Transition from './transition.js'
import * as Verdict from './verdict.js'

export { proveFn as fn } from './prove/fn.js'
export { machine } from './prove/machine.js'
export type { MachineProofEntry, MachineProofReport } from './prove/machine.js'
export {
  policy,
  policyAllConsistent,
  policyConsistent,
  policyImplies,
  type PolicyConsistencyReport,
} from './prove/policy.js'
export { SolverUnavailableError }
export {
  Solver,
  SolverAnswer,
  z3SolverLayer,
  type SolverBackend,
  type SolverProblem,
} from './prove/solve.js'
export type { WitnessReport } from './prove/witness.js'

export interface ProveOptions {
  /**
   * How long one proof takes, in milliseconds: the synchronous checks before
   * the solver, a wait for another proof's turn and the solver's own time;
   * when it passes the answer is `Unknown`.
   * Default 10,000. A check over a floating-point (finite real) field stops
   * at 2 s whatever this is.
   */
  readonly timeoutMs?: number
}

/**
 * Prove that every value `schema` accepts satisfies `goal`: that it is true,
 * not null and not refused. Runs Tier 3 first; asks Z3 where it is
 * undecided, and for a witness where it refutes the goal. A refutation
 * Tier 3 decided stands without the solver.
 */
export const invariant = <S extends Schema.Top>(
  schema: S,
  goal: Expr.Expr<S['Type'], boolean | null>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    const checked = beforeSolver(options, () => AbstractCheck.checkInvariant(schema, goal))
    if (Result.isFailure(checked)) return Effect.succeed(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Verdict.isTrue(tier3)) return Effect.succeed(tier3)
    const solved = Effect.map(
      refute([[[], schema]], [], [goal.node], options, env => !holdsOf(goal.node, env), spentMs),
      ({ verdict }) => verdict,
    )
    if (!Verdict.isFalse(tier3)) return solved
    return solved.pipe(
      Effect.map(found => (Verdict.isFalse(found) ? found : tier3)),
      Effect.catchTag('SolverUnavailableError', () => Effect.succeed(tier3)),
    )
  })

/**
 * Prove that `transition` leaves every state `stateSchema` accepts, under an
 * input its input Schema accepts and a guard that holds, a state the Schema
 * still accepts. Runs Tier 3 first. Where it proves the step and there is no
 * `ensures`, the proof stands; where it cannot show a fact of the Schema (a
 * check it cannot read, a union member, a finite number), the answer is its
 * `Unknown`, which the solver could not improve on; where it refutes the
 * step, the solver is asked only for a witness, and the refutation stands
 * without one.
 */
export const transition = <S extends Schema.Top, I, Emit, Supplied>(
  stateSchema: S,
  tr: Transition.Transition<S['Type'], I, Emit, Supplied>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.map(proveTransition(stateSchema, tr, options), ({ verdict }) => verdict)
