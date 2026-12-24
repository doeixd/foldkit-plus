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
import { ownNode } from '../nodeTree.js'
import type * as Front from '../passes/front.js'
import { wrap } from '../ops/core.js'
import { isOp } from '../ops/eq.js'
import { evalNode } from '../ops/eval.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { snapshotProofRequest, throughStore, type ProofSubject } from './evidence.js'
import { factAssumptionsKey, prefixFact, type ProveFact } from './facts.js'
import { refute } from './refute.js'
import type { Proof } from './solve.js'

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

/** The slices of the environment a question reads, each with the Schema it is asked over. */
const slicesOf = (question: Question): ReadonlyArray<Slice> => [
  [['state'], question.state],
  ...Option.toArray(Option.map(question.input, (input): Slice => [['input'], input])),
  ...Option.toArray(Option.map(question.supplied, (supplied): Slice => [['supplied'], supplied])),
]

// The question's envelope is always a record of slices. A typed Struct reads it
// as exact, while inSlice (also used for facts and rules) calls it storage.
// Only that first position is interchangeable. Keep every read inside a slice,
// including the distinction between omitted and explicit storage forms.
const overSlices = ({ state, input, supplied, given, before, after }: Question): Question => {
  const lift = Node.rewriteReads(
    path =>
      path.segments.length > 0 && path.forms?.[0] === 'exact'
        ? Node.Path({ ...path, forms: Node.formsJoined(Node.SLICE_FORMS, path.forms, 1) })
        : path,
    opaque => opaque,
  )
  return {
    state,
    input,
    supplied,
    given: lift(ownNode(given)),
    before: lift(ownNode(before)),
    after: lift(ownNode(after)),
  }
}

/**
 * What a question's proof is of: its claim by the claim's hash, over the
 * Schema of every slice of the environment it may read, under the evaluator
 * whose outcomes it compares. A question is the same wherever it is asked
 * from, so two values holding one part, or two transitions writing it alike,
 * share the proof. The timeout is not part of it: a proof does not depend on
 * how long the solver was given.
 */
const subjectOf = (
  question: Question,
  facts: ReadonlyArray<ProveFact<any>> | undefined,
  front: Front.Front | undefined,
): ProofSubject => ({
  contract: fingerprint(wrap<never, unknown>(claimOf(question))),
  schema: Option.some(
    Schema.Struct(Object.fromEntries(slicesOf(question).map(([[at], schema]) => [at, schema]))),
  ),
  ...(front === undefined ? {} : { front }),
  assumptions: {},
  ...(facts === undefined || facts.length === 0
    ? {}
    : { factAssumptions: factAssumptionsKey(facts) }),
})

/**
 * A `Change.Decider` that asks Z3 for a state, an input and a supplied value
 * the guard admits where `before` and `after` differ, within `timeoutMs`
 * (default 10,000) per question. `True` is none; `False` carries one the
 * evaluator reproduced; a timeout, the solver's own unknown, an operation it
 * does not read and a solver that will not load are `Unknown`, each with its
 * cause. With an `Artifact.EvidenceStore` provided, a `True` is kept under the
 * question's key (its claim, the Schemas of `state`, `input` and `supplied`,
 * the solver's name, encoding and version, the prover's version, the
 * evaluator's, and any explicit `facts`) and served without asking again;
 * nothing else is kept.
 */
export const changeDecider = (rawOptions?: ProveOptions): Decider => {
  const options = snapshotProofRequest(rawOptions)
  return rawQuestion => {
    const question = overSlices(rawQuestion)
    const prefixedFacts = options?.facts?.map(fact => prefixFact(fact, ['state']))
    const prefixedOptions =
      prefixedFacts === undefined ? options : Object.freeze({ ...options, facts: prefixedFacts })
    const asked: Effect.Effect<Proof> = refute(
      slicesOf(question),
      [question.given],
      [Node.Call({ op: isOp, args: [question.before, question.after] })],
      prefixedOptions,
      env => outcomeOf(question.before, env) !== outcomeOf(question.after, env),
    ).pipe(
      Effect.map(({ verdict }) => verdict),
      Effect.catchTag('SolverUnavailableError', error =>
        Effect.succeed(Verdict.Unknown(`the solver did not load: ${String(error.cause)}`)),
      ),
    )
    return Effect.map(
      throughStore(
        subjectOf(question, prefixedFacts, options?.front),
        asked,
        proof => proof,
        proof => proof,
      ),
      ({ value }): Verdict.Verdict => value,
    )
  }
}
