/**
 * Declarative authorization policies (`@doeixd/metakit/policy`, browser & server safe).
 *
 * Keeps authority (`{ row, principal }`) strictly scoped apart from data
 * validity (`row` invariants): `Policy` rules can read both `row` and
 * `principal`, while `Schema` invariants can never reference `principal`.
 *
 * Supports runtime `Policy.allow(policy, rule, env)`, partial-evaluation
 * `Policy.can(policy, rule, partial)` (for UI/agent hints), and synchronous
 * Tier 3 Zone checks (`checkImplication`, `checkConsistent`).
 * For Tier 4 Z3 escalation and counterexample witnesses, pass a `Policy` to
 * `Prove.policyImplies` or `Prove.policyConsistent` in `@doeixd/metakit/prove`.
 *
 * Building a policy is `policyMake.ts`, asking one `policyRun.ts` and its
 * checks `policyChecks.ts`; this module only groups them, so building a
 * policy reaches no reader.
 */
export {
  make,
  type Definition,
  type Policy,
  type PolicyEnv,
  type RuleOf,
  type Rules,
} from './policyMake.js'
export { checkConsistent, checkImplication } from './policyChecks.js'
export { allow, can } from './policyRun.js'
