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
import type * as Expr from './expr.js'
import * as Front from './passes/front.js'
import { beforeSolver, refute, SolverUnavailableError, type Proof } from './prove/solve.js'
import { frontFact, type ProveFact } from './prove/facts.js'
import { frontPipelines, fronted } from './prove/frontPipelines.js'
import { proveTransition } from './prove/transition.js'
import { holdsOf } from './prove/witness.js'
import type * as Transition from './transition.js'
import * as Verdict from './verdict.js'

export { changeDecider } from './prove/change.js'
export { ChangeDirection, direction, implies } from './prove/direction.js'
export {
  diffDirection,
  type DiffDirectionOptions,
  type DiffDirectionReport,
  type EntryDirection,
} from './prove/diffDirection.js'
export { schemaDirection } from './prove/schemaDirection.js'
export {
  machineMigration,
  type ArmMigrationProof,
  type MachineMigrationReport,
} from './prove/machineMigration.js'
export { migration, roundTrip, type RoundTripReport } from './prove/migration.js'
export {
  assume,
  whole,
  type AssumeEvidence,
  type AssumedTermFact,
  type ProveFact,
  type WholeSlotFact,
} from './prove/facts.js'
export { proveFn as fn } from './prove/fn.js'
export { proveImplements as implements } from './prove/implements.js'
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
  z3Target,
  type SolverBackend,
  type SolverProblem,
} from './prove/solve.js'
export type { WitnessReport } from './prove/witness.js'

export interface ProveOptions<Env = any> {
  /**
   * How long one proof takes, in milliseconds: the synchronous checks before
   * the solver, a wait for another proof's turn and the solver's own time;
   * when it passes the answer is `Unknown`.
   * Default 10,000. A check over a floating-point (finite real) field stops
   * at 2 s whatever this is.
   */
  readonly timeoutMs?: number
  /**
   * The rewrites the goal's or the transition's terms go through before
   * anything is proved of them (`Front` from `@doeixd/metakit/kit`); default
   * `Front.standard`. Each rewrite changes no answer, so a proof of the
   * rewritten terms is a proof of the terms given.
   */
  readonly front?: Front.Front
  /**
   * Explicit facts handed to the prover (`Prove.whole`, `Prove.assume`),
   * recorded in `ProofEvidence.assumptions` and keyed in `EvidenceStore`.
   */
  readonly facts?: ReadonlyArray<ProveFact<Env>>
}

/**
 * Prove that every value `schema` accepts satisfies `goal`: that it is true,
 * not null and not refused. Runs Tier 3 first; asks Z3 where it is
 * undecided, and for a witness where it refutes the goal. A refutation
 * Tier 3 decided stands without the solver.
 */
export const invariant = <S extends Schema.Top>(
  schema: S,
  given: Expr.Expr<S['Type'], boolean | null>,
  options?: ProveOptions<S['Type']>,
): Effect.Effect<Proof, SolverUnavailableError> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    const goal = fronted(frontPipelines(options?.front ?? Front.standard).invariant, given)
    const checked = beforeSolver(options, () => AbstractCheck.checkInvariant(schema, goal))
    if (Result.isFailure(checked)) return Effect.succeed(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Verdict.isTrue(tier3)) return Effect.succeed(tier3)
    const frontedOptions =
      options?.facts === undefined
        ? options
        : {
            ...options,
            facts: options.facts.map(fact =>
              frontFact(fact, expr =>
                fronted(frontPipelines(options?.front ?? Front.standard).invariant, expr),
              ),
            ),
          }
    return Effect.map(
      refute(
        [[[], schema]],
        [],
        [goal.node],
        frontedOptions,
        env => !holdsOf(goal.node, env),
        spentMs,
      ),
      ({ verdict }) => verdict,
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
