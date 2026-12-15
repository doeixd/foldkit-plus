/**
 * Tier 3 synchronous implication check (`checkImplies`): refines the abstract
 * state by `holds(antecedent)` and checks whether `consequent` is entailed.
 *
 * Returns ONLY `True` or `Unknown` — never an un-replayed `False`, and never
 * lowers through Kleene `Expr.implies` (`!A || B`), which is unsound when
 * `antecedent` evaluates to `null` or `Refusal`.
 */
import type * as Expr from '../expr.js'
import type * as Node from '../node.js'
import * as Verdict from '../verdict.js'
import { fieldsOf } from './fields.js'
import { normalize } from './normalize.js'
import { AbstractState } from './state.js'
import { rulesUnder } from './stepCheck.js'
import { proved, undecided } from './support.js'
import type { Slice } from './unordered.js'

/**
 * Tier 3 synchronous implication check: in every environment admitted by
 * `slices` where `antecedent` evaluates to `true`, does `consequent` evaluate
 * to `true`?
 *
 * Returns `True` when proved synchronously (including when `antecedent` is
 * unsatisfiable under the Schema invariants) and `Unknown` otherwise so the
 * prover always escalates to Z3 with witness replay for any refutation.
 */
export const checkImplies = (
  slices: ReadonlyArray<Slice>,
  antecedent: Node.Node,
  consequent: Node.Node,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<never> => {
  const fields = fieldsOf(slices)
  const invariants = slices.flatMap(([under, schema]) => rulesUnder(schema, under)).map(normalize)
  const ant = normalize(antecedent)
  const cons = normalize(consequent)
  const state = new AbstractState([...invariants, ant, cons], fields, undefined, options)
  for (const inv of invariants) state.assume(inv)
  state.assume(ant)
  if (!state.propagate()) return proved('zone')
  const verdict = state.entails(cons)
  return Verdict.isTrue(verdict)
    ? verdict
    : undecided('imprecise', 'tier 3 could not prove implication')
}
