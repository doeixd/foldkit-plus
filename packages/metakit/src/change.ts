/**
 * Change plans (`@doeixd/metakit/change`): what one step of a transition does
 * to a derived value, decided from their definitions before either runs.
 *
 * A plan is one of seven answers, each with the evidence it rests on:
 * `Unaffected` (the step writes nothing the value reads), `Preserved` (it
 * writes what the value reads and the value is the same after),
 * `Conditional` (unchanged when the value held is `stable`, else evaluate
 * it), `Delta` (keep it from the row changes of one list,
 * `@doeixd/metakit/kept`), `Shift` (add a term read before the step),
 * `NeverAdmitted` (no step passes the guard) and `Recompute`, with its
 * reason. It is decided cheapest first: footprints, then the step's writes
 * put in place of what they write and read by the property tables and the
 * facts a caller hands in (`Abstract.facts`), and a decider
 * (`Prove.changeDecider`) only for what those leave. A plan claims nothing of
 * a step that was refused.
 */
import { Effect, Option } from 'effect'
import { planPair, stepOf, type Batch, type Planning } from './changePlan.js'
import { partKeys } from './changeRules.js'
import { Plan, type Decider, type Planned, type Plans, type Stage } from './changeShape.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import type { FactSource, FactSources } from './ops/factSource.js'
import type { Expr } from './path.js'
import type { Transition, TransitionEnv } from './transitionShape.js'

export type { LinearForm } from './changeLinear.js'
export type { Planning } from './changePlan.js'
export {
  Plan,
  Preservation,
  Reason,
  type Decider,
  type Monotone,
  type Part,
  type Planned,
  type Plans,
  type Question,
  type Report,
  type Stage,
} from './changeShape.js'

export interface PlanOptions<Env, R> {
  /** What is known of the environment without its values, over `{ state, input }` (`Abstract.facts`). */
  readonly facts?: FactSources<Env>
  /** Asked only where footprints, the property tables and the facts decide nothing, and only over integers. */
  readonly decide?: Decider<R>
}

export interface PlansOptions<T, R> {
  /** The facts for each transition's environment (`t => Abstract.facts({ state, input })`). */
  readonly facts?: (transition: T) => FactSources<never>
  /** Asked only where footprints, the property tables and the facts decide nothing, and only over integers. */
  readonly decide?: Decider<R>
  /** The most pairs the decider is asked about; each pair past it is `Recompute(Undecided)`, named in the report. */
  readonly budget?: number
}

const isList = <T>(value: T | ReadonlyArray<T>): value is ReadonlyArray<T> => Array.isArray(value)

const sourcesOf = (facts: FactSources<never>): ReadonlyArray<FactSource<never>> =>
  isList(facts) ? facts : [facts]

/**
 * The plan for every pair of `transitions` and `values`, expressions over
 * their state (`Path.from(State)`), and the report of what planning cost.
 * Pairs share what they find: whether a step admits anything is asked once
 * per transition, and a part of a value shown kept by a step (a total, a
 * parity) is kept for every value that holds it, so a decider is asked about
 * a part held by several values once per step.
 */
export const plans = <State, T extends Planning<NoInfer<State>>, R = never>(
  over: {
    readonly transitions: ReadonlyArray<T>
    readonly values: ReadonlyArray<Expr<State, unknown>>
  },
  options: PlansOptions<NoInfer<T>, R> = {},
): Effect.Effect<Plans<T, Expr<State, unknown>>, never, R> =>
  Effect.gen(function* () {
    const counted = new Map<string, number>()
    for (const value of over.values)
      for (const key of partKeys(value.node)) counted.set(key, (counted.get(key) ?? 0) + 1)
    const batch: Batch<R> = {
      decide: options.decide,
      budget: options.budget ?? Infinity,
      shared: new Set(Array.from(counted).flatMap(([key, n]) => (n > 1 ? [key] : []))),
      pairs: 0,
      questions: 0,
      millis: 0,
    }
    const pairs: Record<Stage, number> = { footprints: 0, rules: 0, decider: 0, none: 0 }
    const planned: Array<Planned<T, Expr<State, unknown>>> = []
    for (const transition of over.transitions) {
      const facts = Option.map(Option.fromUndefinedOr(options.facts), of =>
        sourcesOf(of(transition)),
      )
      const step = stepOf(transition, facts)
      for (const value of over.values) {
        const { plan, stage } = yield* planPair(batch, step, value.node)
        pairs[stage]++
        planned.push({ transition, value, plan, stage })
      }
    }
    return {
      plans: planned,
      report: {
        pairs,
        questions: batch.questions,
        millis: batch.millis,
        undecided: planned.filter(
          ({ plan }) => plan._tag === 'Recompute' && plan.reason._tag === 'Undecided',
        ),
      },
    }
  })

/**
 * The plan for one step of `transition` against `derived`, an expression over
 * its state (`Path.from(State)`): `plans` of the one pair. Footprints answer
 * `Unaffected` without reading a term; a guard nothing passes is
 * `NeverAdmitted`; a reordering against a value that reads only which rows a
 * list holds, an integer term whose linear form the step does not change, a
 * total over keyed rows under a transfer between two keys shown held and
 * apart, and a value whose every reached part is one of these are
 * `Preserved`; a comparison of a path the step moves one way is
 * `Conditional`; then `decide` is asked, over integers only; a fold over a
 * keyed list is `Delta`; integer arithmetic whose change can be carried
 * through its operators is `Shift`; anything else is `Recompute`.
 */
export const plan = <State, Input, Emit, Supplied, R = never>(
  transition: Transition<State, Input, Emit, Supplied>,
  derived: Expr<NoInfer<State>, unknown>,
  options: PlanOptions<NoInfer<TransitionEnv<State, Input, Supplied>>, R> = {},
): Effect.Effect<Plan, never, R> => {
  const facts = options.facts
  return Effect.map(
    plans<State, Planning<State>, R>(
      { transitions: [transition], values: [derived] },
      {
        ...(facts === undefined ? {} : { facts: () => facts }),
        ...(options.decide === undefined ? {} : { decide: options.decide }),
      },
    ),
    ({ plans: [only] }) => only!.plan,
  )
}

/**
 * What a derived value holds after a step its plan answered, given what it
 * held before: it is evaluated only where the plan says to. A runtime that
 * keeps a `Delta` value moves it by its row changes instead
 * (`Kept.fromExpr`), and one that applies a `Shift` adds its term
 * (`Change.shift`); `follow`, which keeps nothing, evaluates both.
 */
export const follow = <A>(plan: Plan, held: A, evaluate: () => A): A => {
  const keeps = Plan.$match(plan, {
    Unaffected: () => true,
    Preserved: () => true,
    Conditional: ({ stable }) => held === stable,
    Delta: () => false,
    Shift: () => false,
    NeverAdmitted: () => true,
    Recompute: () => false,
  })
  return keeps ? held : evaluate()
}

/**
 * The value after a step its plan answered `Shift`, from `held`, the value
 * before it, and `before`, the step's environment `{ state, input, supplied }`
 * before it commits: `held` plus the plan's term read there. The plan showed
 * every part within the safe range on every admitted step, so it throws only
 * on an environment no Schema decoded, as a defect.
 */
export const shift = (
  plan: Extract<Plan, { readonly _tag: 'Shift' }>,
  held: number,
  before: unknown,
): number => {
  const by = evalNode(plan.by, before)
  if (typeof by !== 'number' || Node.isRefusal(by))
    throw new Error(`[metakit] Change.shift: the plan's term gave ${String(by)}, not an integer`)
  return held + by
}
