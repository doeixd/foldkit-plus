/**
 * The kernel's functions over nodes (`@doeixd/metakit/build`), for a language written
 * on metakit that builds its own constructors: `foldkit-entity`'s `Expr`
 * builds metakit nodes through these.
 *
 * `wrap` types a node as an `Expr`, `toNode` takes an `Expr` or a literal to
 * its node, and `call` builds a call of a core or foreign operator.
 * `evalNode`, `residualizeNode`, `judgeNode` and `readsOfNode` are the
 * readers `Expr.evaluate`, `Expr.residualize`, `Expr.judge` and `Expr.reads`
 * run, over a node; `settleNode` is the value `judgeNode` decides from, for a
 * node that is not a predicate. A second reader shares the reference's rules
 * through `normalizeRead` (a read of `-0` is `0`), `matchArm` (the case a
 * `Match` takes), `applyForeign` (a foreign call's refusals and Schema checks)
 * and `formatValue` (a value in a refusal's detail). `coreOps` holds the
 * descriptor of every core operator by id, `coreArity` its argument count and
 * `isCoreOpId` says whether a string names one of them. `rows` builds a `Rows`
 * node carrying the reference reading for evaluation and partial judgement.
 * `Facts` exposes what a reader can establish about a term, Schema or value.
 */
import { isForeign, type AnyOp } from './node.js'
import { call as callNode, type ExprInput } from './ops/core.js'
import { coreArity } from './ops/arity.js'
import type { Expr } from './path.js'

export {
  isExpr,
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type NullOf,
  type ValueOfInput,
} from './ops/core.js'
export {
  applyForeign,
  evalNode,
  matchArm,
  normalizeRead,
  type ForeignImplementation,
  type ForeignImplementations,
} from './ops/eval.js'
export { formatValue } from './ops/format.js'
export * as Facts from './facts.js'
export { judgeNode, settleNode, Settled } from './ops/judge.js'
export { attestClaims, ClaimResult, type ClaimSamples } from './ops/lawEquations.js'
export { readsOfNode, readsOfTerm } from './ops/reads.js'
export { coreArity } from './ops/arity.js'
export { coreOps, isCoreOpId } from './ops/table.js'
export { reduceProperties } from './ops/reduceProperties.js'
export { rows } from './ops/rowsReading.js'
export { residualizeNode } from './ops/residualize.js'
export { sameAnswer } from './ops/sameAnswer.js'

/** Build a core or foreign call. Throws if a core operator gets the wrong number of arguments. */
export const call = <Env, A>(
  op: AnyOp,
  args: ReadonlyArray<ExprInput<Env, unknown>>,
): Expr<Env, A> => {
  if (!isForeign(op)) {
    const expected = coreArity[op.id]
    if (args.length !== expected) {
      throw new Error(`[metakit] ${op.id} expects ${expected} arguments, got ${args.length}`)
    }
  }
  return callNode(op, args)
}
