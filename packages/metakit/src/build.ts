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
 * and `formatValue` (a value in a refusal's detail); a decoder applies the
 * builder's checks through `caseProblem` (a `Match`'s case labels) and
 * `declaresNoNul` (a check that refuses text holding a NUL). `coreOps` holds the
 * descriptor of every core operator by id, `coreArity` its argument count and
 * `isCoreOpId` says whether a string names one of them. One operator's
 * descriptor comes from its family's entry (`Str.ltOp` of `@doeixd/metakit/str`
 * is `str.lt`), so a bundle keeps only the descriptors it names.
 * `Facts` exposes what a reader can establish about a term, Schema or value.
 */
import { isForeign, type AnyOp } from './node.js'
import { call as callNode, type ExprInput } from './ops/core.js'
import { coreArity } from './ops/arity.js'
import type { Expr } from './path.js'

export { absenceOf, type AbsenceForms, type AbsenceInfo, type NullWritePolicy } from './absence.js'
export { HeldForm, heldFormOf, readHeldValue } from './heldForms.js'
export { CheckMeaning, KNOWN_CHECK_IDS, readCheck, type CheckKind } from './schemaChecks.js'
export {
  discriminantOf,
  discriminantOfSchema,
  type DiscriminatedUnion,
  type DiscriminantKey,
  type UnionVariant,
} from './unionDiscriminant.js'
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
  readSegments,
  type ForeignImplementation,
  type ForeignImplementations,
} from './ops/eval.js'
export { formatValue } from './ops/format.js'
export * as Facts from './facts.js'
/** `knownVerdict` is the verdict a fully known value gives; `residualVerdict` reads it off a residual literal. */
export { judgeNode, knownVerdict, settleNode, Settled } from './ops/judge.js'
export { attestClaims, ClaimResult, type ClaimSamples } from './ops/lawEquations.js'
export { readsOfNode, readsOfTerm } from './ops/reads.js'
export { caseProblem } from './exprMatch.js'
export { declaresNoNul } from './schemaAdmits.js'
export { coreArity } from './ops/arity.js'
export { coreOps, isCoreOpId } from './ops/table.js'
export * as RewritePolicy from './ops/rewritePolicy.js'
export type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
export { reduceProperties } from './ops/reduceProperties.js'
export { foreignArgsWithin } from './ops/lawsForeign.js'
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
