/**
 * Inspectable, pure, terminating expressions indexed by a typed environment
 * `Env` (`Expr<Env, A>`).
 *
 * - `Expr.refine` attaches a symbolic `Expr` to an Effect `Schema` as both a
 *   real `Schema.makeFilter` runtime check and a `SchemaAST` annotation.
 * - `Expr.in` builds an expression over a multi-slice environment such as
 *   `{ row: Account, principal: Principal }` or `{ model: State }`.
 * - `Expr.eval`, `Expr.residualize`, `Expr.judge`, `Expr.reads`, and
 *   `Expr.lift` operate on any `Expr`.
 *
 * The constructors are `exprTerms.ts` and the readers `exprRead.ts`; this
 * module only groups them, so building a term reaches no reader.
 */
export type { Expr } from './path.js'
export type { EnvOfInput, ExprInput } from './ops/core.js'
export type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
export type { ForeignRewriteEvidence } from './ops/lawsForeign.js'
export type {
  EvidenceAssurance,
  ForeignClaimKind,
  ForeignRewritePolicy,
} from './ops/rewritePolicy.js'
export { isExpr, wrap as fromNode } from './ops/core.js'
export { EVALUATION_VERSION } from './ops/eval.js'
export * as RewritePolicy from './ops/rewritePolicy.js'
import { evaluate } from './exprRead.js'
import { inEnv } from './exprTerms.js'

// `in` and `eval` cannot name an imported binding, so these two are exported
// from local ones: a bundler writes `export { x as eval } from` as an import.
export { evaluate as eval, inEnv as in }
export {
  all,
  andThen,
  any,
  implies,
  inEnv,
  lift,
  lit,
  not,
  NullAs,
  opaque,
  orElse,
  reads,
  when,
  type PlainLiteral,
} from './exprTerms.js'
export {
  evalResult,
  evaluate,
  holds,
  isSpecialized,
  judge,
  residualize,
  specialize,
  type FactPartialOptions,
  type PartialEnv,
  type PartialOptions,
  type ReaderOptions,
  type Specialized,
} from './exprRead.js'
export {
  Applied,
  Assumption,
  FactMatch,
  assumptionCondition,
  type AssumptionScope,
  type FactConstant,
  type FactSource,
  type FactSources,
  type LeftAlone,
  type LeftAloneReason,
  type Receipt,
} from './ops/factSource.js'
export { explain, type Explanation, type Part, type Reading } from './guardExplain.js'
export { match, matchOrElse, matchTags, matchTagsExhaustive } from './exprMatch.js'
export { refine } from './exprRefine.js'
export {
  isProjectedRead,
  PROJECTED_READ_ID,
  REFINEMENT_ANNOTATION_KEY,
  refinementsOf,
  rulesOf,
  rulesOfExact,
  type ExactRules,
  type Refinement,
  type UnreadCheck,
} from './exprRules.js'
export { show } from './exprShow.js'
