/**
 * A change plan's decider over Z3: whether an admitted step can give a derived
 * value another outcome. `Change.plan` asks it only what footprints, the
 * property tables and the facts leave, and only over integers.
 */
import { Effect, Option, Schema } from 'effect'
import type { Slice } from '../abstract/check.js'
import { fingerprint } from '../artifactCanonical.js'
import type { Decider, Question } from '../change.js'
import * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import { isOp } from '../ops/eq.js'
import { evalNode } from '../ops/eval.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { throughStore, type ProofSubject } from './evidence.js'
import { refute, type Proof } from './solve.js'

/** A value (`-0` apart from `0`), a null, or a refusal by its reason, as text. */
const outcomeOf = (node: Node.Node, env: unknown): string => {
  const value = evalNode(node, env)
  return Node.isRefusal(value)
    ? `refused: ${value.reason}`
    : JSON.stringify(value ?? null, (_, part) => (Object.is(part, -0) ? '-0' : part))
}

/** The claim a question asks to prove, as a term: where the guard holds, the two sides are one. */
const claimOf = (question: Question): Node.Node =>
  Node.If({
    cond: question.given,
    then: Node.Call({ op: isOp, args: [question.before, question.after] }),
    otherwise: Node.Lit({ value: true }),
  })

/**
 * What a question's proof is of: its claim by the claim's hash, over the
 * Schema of the environment it is asked over. A question is the same wherever
 * it is asked from, so two values holding one part, or two transitions
 * writing it alike, share the proof.
 */
const subjectOf = (question: Question): ProofSubject => ({
  contract: fingerprint(wrap<never, unknown>(claimOf(question))),
  schema: Option.some(
    Schema.Struct({
      state: question.state,
      ...Option.match(question.input, { onNone: () => ({}), onSome: input => ({ input }) }),
    }),
  ),
})

/**
 * A `Change.Decider` that asks Z3 for a state and an input the guard admits
 * where `before` and `after` differ, within `timeoutMs` (default 10,000) per
 * question. `True` is none; `False` carries one the evaluator reproduced; a
 * timeout, the solver's own unknown, an operation it does not read and a
 * solver that will not load are `Unknown`. With an `Artifact.EvidenceStore`
 * provided, a `True` is kept under the question's key (its guard, sides and
 * Schemas, the solver's name, encoding and version, the prover's version and
 * `timeoutMs`) and served without asking again; nothing else is kept.
 */
export const changeDecider =
  (options?: ProveOptions): Decider =>
  question => {
    const slices: ReadonlyArray<Slice> = [
      [['state'], question.state],
      ...Option.toArray(Option.map(question.input, (input): Slice => [['input'], input])),
    ]
    const asked: Effect.Effect<Proof> = refute(
      slices,
      [question.given],
      [Node.Call({ op: isOp, args: [question.before, question.after] })],
      options,
      env => outcomeOf(question.before, env) !== outcomeOf(question.after, env),
    ).pipe(
      Effect.map(({ verdict }) => verdict),
      Effect.catchTag('SolverUnavailableError', error =>
        Effect.succeed(Verdict.Unknown(`the solver did not load: ${String(error.cause)}`)),
      ),
    )
    return Effect.map(
      throughStore(
        subjectOf(question),
        options?.timeoutMs,
        asked,
        proof => proof,
        proof => proof,
      ),
      ({ value }): Verdict.Verdict => value,
    )
  }
