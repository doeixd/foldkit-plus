/**
 * The budget `History.verify` runs under: the one the caller gave, or
 * `DEFAULT_BUDGET`, and the `Exceeded` run that names which limit ran out and
 * whether it was the default.
 */
import { Option } from 'effect'
import { DEFAULT_BUDGET, type VerificationRun, type VerifyBudget } from './historyTypes.js'

type Limit = 'steps' | 'evaluations'

/** The `Exceeded` variant of a run. */
export type ExceededRun = Extract<VerificationRun, { readonly _tag: 'Exceeded' }>

/** A budget ready to charge. */
export interface ResolvedBudget {
  readonly budget: VerifyBudget
  /** The first limit that is not a finite count, which ends the run before its first step. */
  readonly invalid: Option.Option<Limit>
  readonly exceeded: (which: Limit, entry: number) => ExceededRun
}

const usable = (limit: number): boolean => Number.isFinite(limit) && limit >= 0

/** Resolve the budget a caller gave (`undefined` for none) into the one a run charges. */
export const resolveBudget = (given: VerifyBudget | undefined): ResolvedBudget => {
  const budget = given ?? DEFAULT_BUDGET
  const defaulted = given === undefined
  let invalid: Option.Option<Limit> = Option.none()
  if (!usable(budget.steps)) invalid = Option.some('steps')
  else if (!usable(budget.evaluations)) invalid = Option.some('evaluations')
  return {
    budget,
    invalid,
    exceeded: (which, entry) => ({
      _tag: 'Exceeded',
      budget: which,
      entry,
      limit: budget[which],
      defaulted,
    }),
  }
}
