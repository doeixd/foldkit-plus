/**
 * `Transition.explain` and `Transition.refusal`: `guardExplain.ts` asked of a
 * transition this copy of MetaKit made. The question is asked here and not
 * there, since `Expr.explain` reads a term with that module and a page of
 * terms holds nothing of transitions.
 */
import type * as Expr from './expr.js'
import { explainGuard, refusalGuard, type Explanation, type PublicRefusal } from './guardExplain.js'
import { ownTransition } from './transitionMade.js'
import type { Transition, TransitionEnv } from './transitionShape.js'

/**
 * Developer explanation of why `transition`'s guard has `Transition.can`'s
 * verdict on `partial`. Redacted paths and Effect `Redacted` values are
 * replaced with `{ _tag: 'Redacted' }`; terms derived from secrets withhold
 * non-boolean values and refusal details. Carries state/supplied places and
 * terms — send `Transition.refusal` to clients.
 */
export const explain = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): Explanation<TransitionEnv<State, Input, Supplied>> =>
  explainGuard(ownTransition(transition), partial, options)

/** Wire-safe public refusal for a client (`Transition.refusal`); carries only input field paths, fixed reason tags, and public labels. */
export const refusal = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): PublicRefusal => refusalGuard(ownTransition(transition), partial, options)
