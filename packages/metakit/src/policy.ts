/**
 * Declarative authorization policies (`@doeixd/metakit/policy`, browser & server safe).
 *
 * Keeps authority (`{ row, principal, next, input? }`) strictly scoped apart
 * from data validity (`row` invariants): `Policy` rules can read `row`,
 * `principal`, `next`, and optional `input`, while `Schema` invariants can
 * never reference `principal`.
 *
 * Supports runtime `Policy.decide` / `Policy.allow`, partial-evaluation
 * `Policy.can`, non-weakening `always` / `Policy.compose` / `Policy.restrict`,
 * scoped related-row folds (`Policy.readable`, `Policy.allRows`), and
 * synchronous Tier 3 Zone checks (`checkImplication`, `checkConsistent`).
 * For Tier 4 Z3 escalation and counterexample witnesses, pass a `Policy` to
 * `Prove.policyImplies` or `Prove.policyConsistent` in `@doeixd/metakit/prove`.
 *
 * Building a policy is `policyMake.ts`, asking one `policyRun.ts` and its
 * checks `policyChecks.ts`; this module only groups them, so building a
 * policy reaches no reader.
 */
export {
  make,
  onNext,
  substituteNext,
  type AlwaysEnv,
  type Definition,
  type NamedRules,
  type Policy,
  type PolicyDisclosure,
  type PolicyEnv,
  type PolicyFullEnv,
  type PolicyInputEnv,
  type PolicyUpdateEnv,
  type RuleEnv,
  type RuleOf,
  type Rules,
} from './policyMake.js'
export { compose, restrict } from './policyCompose.js'
export { allRows, readable } from './policyScope.js'
export { checkConsistent, checkImplication } from './policyChecks.js'
export { allow, can, decide, type EnvOfRule, type PolicyDecision } from './policyRun.js'
