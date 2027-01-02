/**
 * What a proof asks of the solver in context (`Solver`) and how it reads the
 * answer: a counterexample is replayed before it is one, and a proof under
 * the caller's facts says whether they admit anything.
 */
import { Effect, Option } from 'effect'
import { nodeOf } from '../term.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { ownNode } from '../nodeTree.js'
import type { Slice } from '../abstract/check.js'
import type { ProveOptions } from '../prove.js'
import { freeze } from '../platform.js'
import * as Verdict from '../verdict.js'
import { snapshotProofRequest } from './evidence.js'
import { partitionFacts } from './facts.js'
import {
  Solver,
  SolverAnswer,
  z3Backend,
  type Proof,
  type SolverUnavailableError,
  timeoutOf,
} from './solve.js'
import { holdsOf, valid } from './witness.js'

// Unrelated solver questions can return the same Unknown.
const unreplayed = freeze({ kind: 'unreplayed', detail: 'the solver assignment' })
const unreproduced: Proof = freeze(
  Verdict.Unknown(
    'the solver assignment could not be reproduced on a valid environment',
    freeze(Option.some(unreplayed)),
  ),
)

const rulesOfSlices = (slices: ReadonlyArray<Slice>): ReadonlyArray<Node.Node> =>
  slices.flatMap(([under, schema]) =>
    Expr.rulesOf(schema).map(rule => Node.inSlice(nodeOf(rule.expr), under)),
  )

/**
 * Whether the solver shows that no environment the Schemas of `slices` accept
 * keeps `given` and the facts of `options`; `false` where it finds one or
 * cannot tell.
 */
const admitsNothing = (
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  spentMs: number,
  perRow: ReadonlyArray<string>,
): Effect.Effect<boolean, SolverUnavailableError> =>
  Effect.gen(function* () {
    const backend = yield* Solver
    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)
    // A goal of `false` fails in every environment, so the search is for one that keeps `given`.
    const answer = yield* Effect.scoped(
      backend.solve({
        slices,
        given: [...rulesOfSlices(slices), ...given, ...assumedNodes],
        goals: [Node.Lit({ value: false })],
        timeoutMs: timeoutOf(options),
        spentMs,
        perRow,
        ...(wholeSlots.length === 0 ? {} : { wholeSlots }),
      }),
    )
    return SolverAnswer.$is('Unsat')(answer)
  })

/**
 * `verdict` as the answer to a claim under the facts of `options`: a `True`
 * lists them, and is vacuous where they, the Schemas of `slices` and `given`
 * admit no environment, since a proof under stronger assumptions asks again
 * whether anything satisfies them. A `True` reached without the
 * facts holds under them too. Anything else, or no facts, is `verdict`.
 */
export const underFacts = (
  verdict: Proof,
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  spentMs: number,
  perRow: ReadonlyArray<string> = [],
): Effect.Effect<Proof, SolverUnavailableError> => {
  const { assumptions } = partitionFacts(options?.facts)
  if (!Verdict.isTrue(verdict) || assumptions.length === 0) return Effect.succeed(verdict)
  return Option.match(verdict.evidence, {
    onNone: () => Effect.succeed(verdict),
    onSome: evidence =>
      Effect.map(
        evidence.vacuous === true
          ? Effect.succeed(true)
          : admitsNothing(slices, given, options, spentMs, perRow),
        (vacuous): Proof =>
          Verdict.True(
            Option.some({
              ...Verdict.Proved(evidence.tier, evidence.solver, assumptions),
              ...(vacuous ? { vacuous: true } : {}),
            }),
          ),
      ),
  })
}

/**
 * Search for an environment the Schemas of `slices` accept where every rule
 * of `given` holds and one of `goals` does not. `True`: there is none, marked
 * vacuous where the facts of `options` leave no environment at all
 * (`underFacts`). `False`: one was found and replayed, `unread` saying that the
 * search left out a rule the solver could not read. Anything else is `Unknown`.
 */
export const refute = (
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  goals: ReadonlyArray<Node.Node>,
  rawOptions: ProveOptions | undefined,
  reproduces: (env: unknown) => boolean,
  /** What of `timeoutMs` the checks before this one spent (`beforeSolver`). */
  spentMs = 0,
  /** The lists to hold as one row (`SolverProblem.perRow`). */
  perRow: ReadonlyArray<string> = [],
): Effect.Effect<
  { readonly verdict: Proof; readonly env: Option.Option<unknown>; readonly unread?: boolean },
  SolverUnavailableError
> => {
  const options = snapshotProofRequest(rawOptions)
  return Effect.gen(function* () {
    const backend = yield* Solver
    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)
    const startedAt = Date.now()
    const solved = yield* Effect.scoped(
      backend.solve({
        slices,
        given: [...rulesOfSlices(slices), ...given, ...assumedNodes].map(ownNode),
        goals: goals.map(ownNode),
        timeoutMs: timeoutOf(options),
        spentMs,
        perRow,
        ...(wholeSlots.length === 0 ? {} : { wholeSlots }),
      }),
    )
    const answered: Effect.Effect<
      { readonly verdict: Proof; readonly env: Option.Option<unknown>; readonly unread?: boolean },
      SolverUnavailableError
    > = SolverAnswer.$match(solved, {
      Unsat: () =>
        Effect.map(
          underFacts(
            Verdict.True(
              Option.some(
                Verdict.Proved(backend === z3Backend ? 'z3' : 'solver', {
                  backend: backend.name,
                  encoding: backend.encoding,
                }),
              ),
            ),
            slices,
            given,
            options,
            spentMs + (Date.now() - startedAt),
            perRow,
          ),
          proved => ({ verdict: proved, env: Option.none() }),
        ),
      Undecided: ({ reason, obligation }) =>
        Effect.succeed({
          verdict: Verdict.Unknown(reason, Option.some(obligation)),
          env: Option.none(),
        }),
      Sat: ({ env, flat, without }) =>
        Effect.succeed(
          valid(slices, env) &&
            given.every(rule => holdsOf(rule, env)) &&
            reproduces(env) &&
            assumedNodes.every(rule => holdsOf(rule, env))
            ? {
                verdict: Verdict.False(Option.some(flat)),
                env: Option.some(env),
                unread: without !== undefined,
              }
            : {
                verdict:
                  without === undefined
                    ? unreproduced
                    : Verdict.Unknown(without.reason, Option.some(without.obligation)),
                env: Option.none(),
              },
        ),
    })
    return yield* answered
  }).pipe(Effect.withSpan('metakit.prove.z3', { attributes: { goals: goals.length } }))
}
