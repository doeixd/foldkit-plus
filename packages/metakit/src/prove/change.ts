/**
 * A change plan's decider over Z3: whether an admitted step can give a derived
 * value another outcome. `Change.plan` asks it only what footprints, the
 * property tables and the facts leave, and only over integers.
 */
import { Effect, Option } from 'effect'
import type { Slice } from '../abstract/check.js'
import type { Decider } from '../change.js'
import * as Node from '../node.js'
import { isOp } from '../ops/eq.js'
import { evalNode } from '../ops/eval.js'
import type { ProveOptions } from '../prove.js'
import * as Verdict from '../verdict.js'
import { refute } from './solve.js'

/** A value (`-0` apart from `0`), a null, or a refusal by its reason, as text. */
const outcomeOf = (node: Node.Node, env: unknown): string => {
  const value = evalNode(node, env)
  return Node.isRefusal(value)
    ? `refused: ${value.reason}`
    : JSON.stringify(value ?? null, (_, part) => (Object.is(part, -0) ? '-0' : part))
}

/**
 * A `Change.Decider` that asks Z3 for a state and an input the guard admits
 * where `before` and `after` differ, within `timeoutMs` (default 10,000) per
 * question. `True` is none; `False` carries one the evaluator reproduced; a
 * timeout, the solver's own unknown, an operation it does not read and a
 * solver that will not load are `Unknown`.
 */
export const changeDecider =
  (options?: ProveOptions): Decider =>
  question => {
    const slices: ReadonlyArray<Slice> = [
      [['state'], question.state],
      ...Option.toArray(Option.map(question.input, (input): Slice => [['input'], input])),
    ]
    return refute(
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
  }
