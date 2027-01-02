/**
 * Whether a transition can fire from what is known so far: a guard partly
 * evaluated over a partial state and input, to disable a button or hide an
 * agent's tool before any input is entered. It is the only use of partial
 * evaluation a transition has, so it lives here: a page that runs
 * transitions and reads their footprints carries none.
 */
import { nodeOf } from './term.js'
import { Option } from 'effect'
import { type Copying, reading } from './copyWalk.js'
import type * as Expr from './expr.js'
import type { InputOf, Machine, SuppliedOf } from './machine.js'
import { inputMessageOf } from './machineMessages.js'
import { type ClientTransitions, isClientArm, isInternalArm } from './machineTypes.js'
import type { Refusal } from './node.js'
import { judgeNode } from './ops/judge.js'
import { checkReaderOptions, type CheckedReaderOptions } from './optionReads.js'
import type { Transition, TransitionEnv } from './transition.js'
import * as Verdict from './verdict.js'
import { ownTransition } from './transitionMade.js'
import type { Authentic } from './made.js'

const canWith = <State, Input, Emit, Supplied>(
  transition: Authentic<Transition<State, Input, Emit, Supplied>>,
  partial: unknown,
  checked: CheckedReaderOptions,
  walk?: Copying,
): Verdict.Verdict<Refusal> =>
  checked.ok
    ? judgeNode(
        nodeOf(transition.when),
        partial,
        checked.foreign,
        checked.rewritePolicy,
        undefined,
        walk,
      )
    : Verdict.Unknown(
        checked.refusal.detail,
        Option.some({ kind: 'unsupported', detail: checked.refusal.at }),
      )

/**
 * Partially evaluate `transition.when` against a partial `{ state, input,
 * supplied }` environment (e.g. `{ state: currentAccount }`), as `Expr.judge`
 * does: a guard known to refuse is `False` carrying the refusal, since the
 * step refuses it too.
 *
 * It reads the guard and no Schema, and a state known in part cannot be
 * checked against one, so it answers over values `covers` admits (plain data
 * in its declared form, not merely `Schema.is`): from a start the Schema
 * refuses, `Transition.step` refuses `State` before the guard, and `can` may
 * still answer `True` (or the guard's refusal). Check a state that comes from
 * outside (`covers`) before asking. `affordances` and `intent(...).can` ask
 * this and answer the same way.
 */
export const can = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<Refusal> =>
  canWith(ownTransition(transition), partial, checkReaderOptions(options))

type PartialDispatch<State, Arm> = {
  readonly state?: Expr.PartialEnv<State>
  readonly input?: Expr.PartialEnv<InputOf<Arm>>
  readonly supplied?: [keyof SuppliedOf<Arm>] extends [never]
    ? never
    : Expr.PartialEnv<SuppliedOf<Arm>>
}

/** The state an arm runs over. */
type StateOf<Arm> = Arm extends {
  readonly when: Expr.Expr<TransitionEnv<infer S, never, never>, boolean | null>
}
  ? S
  : never

/** Admission and client message construction for one arm of a machine. */
export interface Intent<State, Tag extends string, Arm> {
  readonly can: (partial: PartialDispatch<State, Arm>) => Verdict.Verdict<Refusal>
  /**
   * The arm's Message, its input checked by the arm's input Schema (a value the Schema refuses throws).
   * The host attaches any supplied values when it dispatches the message.
   */
  readonly message: (input: InputOf<Arm>) => { readonly _tag: Tag; readonly input: InputOf<Arm> }
}

/**
 * The intent of `arm`, taken from a machine's `transitions`: its message is
 * tagged with the arm's `name`, and its `can` checks the guard against the
 * values you give it, using `options` for custom operation implementations
 * and the rewrite policy. It checks no membership: for a machine built with
 * `attach` or `compose`, take the arm from that machine (`attached.transitions['cart/Add']`),
 * since a message built from the child's arm carries the child's tag and
 * `dispatch` refuses it as an unknown message.
 */
export const intent = <
  Arm extends {
    readonly _tag: 'Transition'
    readonly name: string
    readonly when: Expr.Expr<never, unknown>
    readonly internal?: never
    readonly answerStates?: never
  },
>(
  arm: Arm,
  options?: Expr.ReaderOptions,
): Intent<StateOf<Arm>, Arm['name'], Arm> => {
  if (!isClientArm(arm)) {
    throw new Error(
      `Machine.intent: transition "${arm.name}" is ${isInternalArm(arm) ? 'an internal arm' : 'an answer arm'}, not a client intent`,
    )
  }
  // cast: Arm is a structural subset of Transition (name, when, and the fields can reads), so the checker finds no overlap.
  const transition = ownTransition(
    arm as unknown as Transition<StateOf<Arm>, unknown, unknown, unknown>,
  )
  const checked = checkReaderOptions(options)
  // Built on the first message, so an arm loaded from a bundle (no input Schema) still answers `can`.
  let Message: ReturnType<typeof inputMessageOf> | undefined
  return {
    can: partial => canWith(transition, partial, checked),
    message: input => {
      Message ??= inputMessageOf(arm.name, transition, 'Machine.intent')
      // cast: the member's input is the arm's own input Schema, whose Type is InputOf<Arm>
      return Message.make({ input }) as { readonly _tag: Arm['name']; readonly input: typeof input }
    },
  }
}

/**
 * Every client-callable tag of `machine`, as `available`, `disabled`, or
 * `pending` (its guard is undecided), using `options` for custom operation
 * implementations and the rewrite policy. Excludes internal and answer arms.
 * Each tag is `can`'s answer, so over states `covers` admits.
 */
export const affordances = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  state: NoInfer<Expr.PartialEnv<State>>,
  options?: Expr.ReaderOptions,
): {
  readonly available: ReadonlyArray<keyof ClientTransitions<Transitions> & string>
  readonly disabled: ReadonlyArray<keyof ClientTransitions<Transitions> & string>
  readonly pending: ReadonlyArray<keyof ClientTransitions<Transitions> & string>
} => {
  type ClientTag = keyof ClientTransitions<Transitions> & string
  const available: Array<ClientTag> = []
  const disabled: Array<ClientTag> = []
  const pending: Array<ClientTag> = []
  const checked = checkReaderOptions(options)
  // Read `state` and `options` once across every client arm with an explicitly threaded walk.
  const partial = { state }
  const walk = reading(true)
  for (const tag of Object.keys(machine.transitions) as Array<ClientTag>) {
    const transition = ownTransition(
      machine.transitions[tag] as Transition<State, unknown, unknown, unknown>,
    )
    if (!isClientArm(transition)) continue
    Verdict.match(canWith(transition, partial, checked, walk), {
      True: () => available.push(tag),
      False: () => disabled.push(tag),
      Unknown: () => pending.push(tag),
    })
  }
  return { available, disabled, pending }
}
