/**
 * Predicate implication (`Prove.implies`) and 5-way change direction
 * (`Prove.direction`, `ChangeDirection`).
 *
 * `Unknown` is kept strictly apart from the four decided outcomes (`Equal`,
 * `Weaker`, `Stronger`, `Incomparable`). Every `False` side carries a
 * replayed witness, Tier 3 uses `checkImplies` (never Kleene `Expr.implies`),
 * and every Schema passes through `rebuilt(...)` first.
 */
import { Data, Effect, Option, Result, Schema } from 'effect'
import type { Slice } from '../abstract/check.js'
import { checkImplies } from '../abstract/readers.js'
import type * as Expr from '../expr.js'
import * as Front from '../passes/front.js'
import type * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Verdict from '../verdict.js'
import { snapshotProofRequest } from './evidence.js'
import { frontFact } from './facts.js'
import { frontPipelines, fronted } from './frontPipelines.js'
import { refute } from './refute.js'
import {
  beforeSolver,
  DEFAULT_TIMEOUT_MS,
  type Proof,
  type SolverUnavailableError,
} from './solve.js'
import { holdsOf } from './witness.js'

/** Five-way direction of change between a `before` and `after` predicate or Schema. */
export type ChangeDirection = Data.TaggedEnum<{
  /** `before <=> after` on every admitted value. */
  Equal: { readonly forward: Proof; readonly backward: Proof }
  /** `before => after`, and `after` also admits `witness` (which `before` rejects). */
  Weaker: {
    readonly forward: Proof
    readonly backward: Proof
    readonly witness: Readonly<Record<string, unknown>>
  }
  /** `after => before`, and `before` also admits `witness` (which `after` rejects). */
  Stronger: {
    readonly forward: Proof
    readonly backward: Proof
    readonly witness: Readonly<Record<string, unknown>>
  }
  /** Neither implies the other; both directions carry replayed witnesses. */
  Incomparable: {
    readonly forward: Proof
    readonly backward: Proof
    readonly onlyBefore: Readonly<Record<string, unknown>>
    readonly onlyAfter: Readonly<Record<string, unknown>>
  }
  /** At least one direction is `Unknown`; `forward` and `backward` preserve any decided half. */
  Unknown: {
    readonly forward: Proof
    readonly backward: Proof
    readonly reason: string
  }
}>

export const ChangeDirection = /* @__PURE__ */ Data.taggedEnum<ChangeDirection>()

const toSlices = (
  schemaOrShape: Schema.Top | Readonly<Record<string, Schema.Top>>,
): ReadonlyArray<Slice> =>
  Schema.isSchema(schemaOrShape)
    ? [[[], rebuilt(schemaOrShape)]]
    : Object.entries(schemaOrShape).map(([name, s]): Slice => [[name], rebuilt(s)])

const impliesSlices = (
  slices: ReadonlyArray<Slice>,
  antecedent: Expr.Expr<any, boolean | null>,
  consequent: Expr.Expr<any, boolean | null>,
  rawOptions: ProveOptions<any> | undefined,
): Effect.Effect<Proof, SolverUnavailableError> => {
  const options = snapshotProofRequest(rawOptions)
  return Effect.suspend(() => {
    const pipeline = frontPipelines(options?.front ?? Front.standard).invariant
    const ant = fronted(pipeline, antecedent)
    const cons = fronted(pipeline, consequent)
    const checked = beforeSolver(options, () => checkImplies(slices, ant.node, cons.node))
    if (Result.isFailure(checked)) return Effect.succeed(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Verdict.isTrue(tier3)) return Effect.succeed(tier3)
    const frontedOptions =
      options?.facts === undefined
        ? options
        : {
            ...options,
            facts: options.facts.map(fact => frontFact(fact, expr => fronted(pipeline, expr))),
          }
    return Effect.map(
      refute(
        slices,
        [ant.node],
        [cons.node],
        frontedOptions,
        env => holdsOf(ant.node, env) && !holdsOf(cons.node, env),
        spentMs,
      ),
      ({ verdict }) => verdict,
    )
  })
}

/**
 * Prove that for every environment admitted by `rebuilt(schema)` (or slice map),
 * whenever `antecedent` holds (`=== true`), `consequent` holds (`=== true`).
 *
 * Uses Tier 3 `checkImplies` first (never Kleene `Expr.implies`), then Z3
 * `refute` with witness replay confirming `holdsOf(antecedent) && !holdsOf(consequent)`.
 */
export function implies<S extends Schema.Top>(
  schema: S,
  antecedent: Expr.Expr<S['Type'], boolean | null>,
  consequent: Expr.Expr<S['Type'], boolean | null>,
  options?: ProveOptions<S['Type']>,
): Effect.Effect<Proof, SolverUnavailableError>
export function implies<Shape extends Readonly<Record<string, Schema.Top>>>(
  shape: Shape,
  antecedent: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
  consequent: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
  options?: ProveOptions<Path.EnvOf<Shape>>,
): Effect.Effect<Proof, SolverUnavailableError>
export function implies(
  schemaOrShape: Schema.Top | Readonly<Record<string, Schema.Top>>,
  antecedent: Expr.Expr<any, boolean | null>,
  consequent: Expr.Expr<any, boolean | null>,
  options?: ProveOptions<any>,
): Effect.Effect<Proof, SolverUnavailableError> {
  return Effect.suspend(() =>
    impliesSlices(toSlices(schemaOrShape), antecedent, consequent, options),
  )
}

const combineDirection = (forward: Proof, backward: Proof): ChangeDirection =>
  Verdict.match<Readonly<Record<string, unknown>>, ChangeDirection>(forward, {
    True: () =>
      Verdict.match<Readonly<Record<string, unknown>>, ChangeDirection>(backward, {
        True: () => ChangeDirection.Equal({ forward, backward }),
        False: ({ witness }) =>
          Option.match(witness, {
            onSome: w => ChangeDirection.Weaker({ forward, backward, witness: w }),
            onNone: () =>
              ChangeDirection.Unknown({
                forward,
                backward,
                reason: 'backward refutation carried no replayed witness',
              }),
          }),
        Unknown: ({ reason }) => ChangeDirection.Unknown({ forward, backward, reason }),
      }),
    False: ({ witness: fwdWitness }) =>
      Verdict.match<Readonly<Record<string, unknown>>, ChangeDirection>(backward, {
        True: () =>
          Option.match(fwdWitness, {
            onSome: w => ChangeDirection.Stronger({ forward, backward, witness: w }),
            onNone: () =>
              ChangeDirection.Unknown({
                forward,
                backward,
                reason: 'forward refutation carried no replayed witness',
              }),
          }),
        False: ({ witness: bwdWitness }) =>
          Option.isSome(fwdWitness) && Option.isSome(bwdWitness)
            ? ChangeDirection.Incomparable({
                forward,
                backward,
                onlyBefore: fwdWitness.value,
                onlyAfter: bwdWitness.value,
              })
            : ChangeDirection.Unknown({
                forward,
                backward,
                reason: 'refutation carried no replayed witness',
              }),
        Unknown: ({ reason }) => ChangeDirection.Unknown({ forward, backward, reason }),
      }),
    Unknown: ({ reason }) => ChangeDirection.Unknown({ forward, backward, reason }),
  })

/**
 * Ask implication both ways (`before => after` and `after => before`) and
 * classify the change as `Equal`, `Weaker`, `Stronger`, `Incomparable`, or
 * `Unknown`, splitting `timeoutMs` across the two directions.
 */
export function direction<S extends Schema.Top>(
  schema: S,
  before: Expr.Expr<S['Type'], boolean | null>,
  after: Expr.Expr<S['Type'], boolean | null>,
  options?: ProveOptions<S['Type']>,
): Effect.Effect<ChangeDirection, SolverUnavailableError>
export function direction<Shape extends Readonly<Record<string, Schema.Top>>>(
  shape: Shape,
  before: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
  after: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
  options?: ProveOptions<Path.EnvOf<Shape>>,
): Effect.Effect<ChangeDirection, SolverUnavailableError>
export function direction(
  schemaOrShape: Schema.Top | Readonly<Record<string, Schema.Top>>,
  before: Expr.Expr<any, boolean | null>,
  after: Expr.Expr<any, boolean | null>,
  options?: ProveOptions<any>,
): Effect.Effect<ChangeDirection, SolverUnavailableError> {
  return Effect.gen(function* () {
    const slices = toSlices(schemaOrShape)
    const totalMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const startedAt = Date.now()
    const forwardBudget = Math.max(1, Math.floor(totalMs / 2))
    const forward = yield* impliesSlices(slices, before, after, {
      ...options,
      timeoutMs: forwardBudget,
    })
    const elapsed = Date.now() - startedAt
    const backwardBudget = Math.max(1, totalMs - elapsed)
    const backward = yield* impliesSlices(slices, after, before, {
      ...options,
      timeoutMs: backwardBudget,
    })
    return combineDirection(forward, backward)
  })
}
