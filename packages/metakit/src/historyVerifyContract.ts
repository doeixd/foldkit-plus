/**
 * `History.verifyContract`: verifies a single-transition `ContractHistory`
 * against an implemented `Transition` by wrapping it in a single-arm machine
 * over `contract.stateSchema`.
 */
import type { Effect } from 'effect'
import { make as makeMachine } from './machineMake.js'
import type { Machine } from './machineTypes.js'
import type { TransitionContract } from './transitionContract.js'
import type { ContractRoots, TaggedEmitSchema } from './transitionEmitTypes.js'
import type { Transition } from './transitionShape.js'
import { runner as referenceRunner } from './historyRunner.js'
import type { AuthoredFor, ContractHistory } from './historySignature.js'
import type { Runner, VerifyBudget } from './historyTypes.js'
import type { Verification } from './historyVerdict.js'
import { verify } from './historyVerify.js'

/**
 * Verify a single-transition `ContractHistory` against an implemented `Transition`.
 * Wraps `transition` in `Machine.make({ state: contract.stateSchema, transitions: { Step: transition } })`
 * and defaults `runner` to `History.runner` and `budget` to `DEFAULT_BUDGET`.
 */
export const verifyContract = <
  State,
  Input,
  Emit,
  Supplied,
  T extends Transition<State, Input, any, Supplied, any>,
  R = never,
  Roots extends ContractRoots | undefined = undefined,
  Dest extends TaggedEmitSchema | undefined = undefined,
>(
  contract: TransitionContract<State, Input, Emit, Supplied, any, boolean, Roots, Dest>,
  transition: T,
  history: ContractHistory<State, Input, Emit, Supplied>,
  options: { readonly budget?: VerifyBudget; readonly runner?: Runner<R> } = {},
): Effect.Effect<Verification<Machine<State, { readonly Step: T }>>, never, R> => {
  const machine = makeMachine({
    state: contract.stateSchema,
    transitions: { Step: transition },
  }) as unknown as Machine<State, { readonly Step: T }>
  const activeRunner = (options.runner ?? referenceRunner) as Runner<R>
  return verify(
    machine,
    history as unknown as AuthoredFor<Machine<State, { readonly Step: T }>>,
    activeRunner,
    options.budget === undefined ? {} : { budget: options.budget },
  )
}
