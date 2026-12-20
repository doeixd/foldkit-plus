/**
 * Whether a transition can fire from what is known so far: a guard partly
 * evaluated over a partial state and input, to disable a button or hide an
 * agent's tool before any input is entered. It is the only use of partial
 * evaluation a transition has, so it lives here: a page that runs
 * transitions and reads their footprints carries none.
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import type { InputOf, Machine, SuppliedOf } from './machine.js'
import { inputMessageOf } from './machineMessages.js'
import { type ClientTransitions, isClientArm, isInternalArm } from './machineTypes.js'
import type { ForeignImplementations, Node, Refusal } from './node.js'
import { judgeNode } from './ops/judge.js'
import { descriptorOf, hasOwn } from './platform.js'
import type { Transition, TransitionEnv } from './transition.js'
import * as Verdict from './verdict.js'

/**
 * Read `options.foreign` once by its own data property, never running a getter
 * or accepting `null` / non-object tables; none where unreadable or invalid.
 */
const foreignOf = (
  options: Expr.ReaderOptions | undefined,
): Option.Option<ForeignImplementations | undefined> => {
  if (options === null || typeof options !== 'object') return Option.some(undefined)
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = descriptorOf(options, 'foreign')
  } catch {
    return Option.none()
  }
  if (descriptor === undefined) return Option.some(undefined)
  if (!hasOwn(descriptor, 'value')) return Option.none()
  const value = descriptor.value
  if (value === undefined) return Option.some(undefined)
  return value !== null && typeof value === 'object'
    ? Option.some(value as ForeignImplementations)
    : Option.none()
}

/**
 * Partially evaluate `transition.when` against a partial `{ state, input,
 * supplied }` environment (e.g. `{ state: currentAccount }`), as `Expr.judge`
 * does: a guard known to refuse is `False` carrying the refusal, since the
 * step refuses it too.
 *
 * It reads the guard and no Schema, and a state known in part cannot be
 * checked against one, so it answers over states the Schema admits: from a
 * start the Schema refuses, `Transition.step` refuses `State` before the
 * guard, and `can` may still answer `True` (or the guard's refusal). Check a
 * state that comes from outside (`Schema.is`) before asking. `affordances`
 * and `intent(...).can` ask this and answer the same way.
 */
export const can = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<Refusal> => {
  const foreign = foreignOf(options)
  if (Option.isNone(foreign)) {
    return Verdict.Unknown(
      'unreadable foreign implementations',
      Option.some({ kind: 'unsupported', detail: 'options.foreign' }),
    )
  }
  return judgeNode(transition.when.node, partial, foreign.value, options?.rewritePolicy)
}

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
    readonly when: { readonly node: Node }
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
  const transition = arm as unknown as Transition<StateOf<Arm>, unknown, unknown, unknown>
  // Built on the first message, so an arm loaded from a bundle (no input Schema) still answers `can`.
  let Message: ReturnType<typeof inputMessageOf> | undefined
  return {
    can: partial => can(transition, partial, options),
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
 * Each tag is `can`'s answer, so over states the Schema admits.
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
  for (const tag of Object.keys(machine.transitions) as Array<ClientTag>) {
    const transition = machine.transitions[tag] as Transition<State, unknown, unknown, unknown>
    if (!isClientArm(transition)) continue
    Verdict.match(can(transition, { state }, options), {
      True: () => available.push(tag),
      False: () => disabled.push(tag),
      Unknown: () => pending.push(tag),
    })
  }
  return { available, disabled, pending }
}
