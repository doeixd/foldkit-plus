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
import { nodeOf } from './term.js'
import type { Slice } from './abstract/check.js'
import { invariantUnder } from './abstract/readers.js'
import type * as Expr from './expr.js'
import * as Front from './passes/front.js'
import { refute, underFacts } from './prove/refute.js'
import { beforeSolver, SolverUnavailableError, type Proof } from './prove/solve.js'
import { frontFact, partitionFacts, type ProveFact } from './prove/facts.js'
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
export { pretty } from './provePretty.js'
export type { MachineProofEntry, MachineProofReport } from './prove/machine.js'
export type { Proof } from './prove/solve.js'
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
 * Prove that `goal` evaluates to `true` for every value `schema` accepts.
 * Tier 3 runs first. When it is undecided or refutes the goal, Z3 tries to
 * settle the proof. A refutation requires a witness that fails the goal in
 * the reference evaluator.
 */
export const invariant = <S extends Schema.Top>(
  schema: S,
  given: Expr.Expr<S['Type'], boolean | null>,
  options?: ProveOptions<S['Type']>,
): Effect.Effect<Proof, SolverUnavailableError> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    const front = frontPipelines(options?.front ?? Front.standard).invariant
    const goal = fronted(front, given)
    const frontedOptions =
      options?.facts === undefined
        ? options
        : {
            ...options,
            facts: options.facts.map(fact => frontFact(fact, expr => fronted(front, expr))),
          }
    const { assumedNodes } = partitionFacts(frontedOptions?.facts)
    const checked = beforeSolver(options, () => invariantUnder(schema, goal, assumedNodes))
    if (Result.isFailure(checked)) return Effect.succeed(checked.failure)
    const { value: tier3, spentMs } = checked.success
    const slices: ReadonlyArray<Slice> = [[[], schema]]
    if (Verdict.isTrue(tier3)) return underFacts(tier3, slices, [], frontedOptions, spentMs)
    const goalNode = nodeOf(goal)
    return Effect.map(
      refute(slices, [], [goalNode], frontedOptions, env => !holdsOf(goalNode, env), spentMs),
      ({ verdict }) => verdict,
    )
  })

/**
 * Prove that `transition` preserves `stateSchema` whenever its guard holds
 * on an admitted state and input. Tier 3 can finish the proof when there is
 * no `ensures`, or return `Unknown` for a Schema check the solver cannot read.
 * When Tier 3 refutes the step, Z3 searches for a witness that can be replayed
 * through the reference evaluator.
 */
export const transition = <S extends Schema.Top, I, Emit, Supplied>(
  stateSchema: S,
  tr: Transition.Transition<S['Type'], I, Emit, Supplied>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.map(proveTransition(stateSchema, tr, options), ({ verdict }) => verdict)
