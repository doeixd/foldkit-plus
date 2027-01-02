/**
 * Change plans (`@doeixd/metakit/change`): what one step of a transition does
 * to a derived value, decided from their definitions before either runs.
 *
 * A plan is an action and its evidence. The action is what a runtime does
 * when the step commits: `Keep` the value, `KeepWhile` its `when` term holds
 * plain `true` over `{ ...before, held }` (otherwise following `otherwise`),
 * `Update` it from the step's change (the row changes of one list, or a term
 * added to it) or `Evaluate` it again, for a reason. The evidence says why the
 * action is sound (footprints, linear forms, a permutation, a transfer between
 * keyed rows, kept parts, a decider's proof, a monotone comparison, a dynamic
 * write key outside a read region), with a
 * receipt of what it assumed. `next` applies a plan, so a runtime never reads
 * the evidence. A plan is decided cheapest first: footprints, then the step's
 * writes put in place of what they write and read by the property tables and
 * the facts a caller hands in (`Abstract.facts`), and a decider
 * (`Prove.changeDecider`) only for what those leave. A plan claims nothing of
 * a step that was refused.
 */
import { Effect, Option } from 'effect'
import { givenBound, givenMillis } from './givenBound.js'
import { planPair } from './changePlan.js'
import { stepOf, type AnyStep, type Batch, type Budget, type Step } from './changeStep.js'
import { partKeys } from './changeRules.js'
import {
  Admission,
  KeepCondition,
  Plan,
  type Decider,
  type Planned,
  type Plans,
  type Row,
  type Stage,
  type Undecided,
} from './changeShape.js'
import { ownTransition } from './transitionMade.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import type { FactSource, FactSources } from './ops/factSource.js'
import { schemaRoots } from './schemaOwn.js'
import type { Expr } from './path.js'
import { made } from './made.js'
import { partOf, positions } from './optionReads.js'
import { dataOf, freeze, isArray, isPlainObject, ownKeys } from './platform.js'
import { isExpr, nodeOf } from './term.js'
import type { Transition, TransitionEnv } from './transitionShape.js'

export type { LinearForm } from './changeLinear.js'
export type { Budget } from './changeStep.js'
export {
  Admission,
  Change,
  KeepCondition,
  Plan,
  Reason,
  Unchanged,
  type Decider,
  type Monotone,
  type Part,
  type Planned,
  type PlannedOf,
  type Plans,
  type Question,
  type Questions,
  type Report,
  type Row,
  type Stage,
  type Undecided,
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
  /** The most the decider is asked, admission questions included; each question past it is not asked, and its pair is `Evaluate(Undecided)`, named in the report. */
  readonly budget?: Budget
}

/** Derived values over one state, as a record or a tuple of expressions. */
export type Values =
  | Readonly<Record<string, Expr<never, unknown>>>
  | ReadonlyArray<Expr<never, unknown>>

/** The state every value in `V` is read over. */
type StateOf<V> = V extends ReadonlyArray<infer Each> ? ReadOver<Each> : ReadOver<V[keyof V]>

type ReadOver<E> = E extends Expr<infer State, unknown> ? State : never

const isList = <T>(value: T | ReadonlyArray<T>): value is ReadonlyArray<T> => isArray(value)

const isTuple = (values: Values): values is ReadonlyArray<Expr<never, unknown>> => isArray(values)

const malformed = (part: string) =>
  new Node.Refusal({ reason: 'unsupported', at: 'Change.plans', detail: part })

const itemsOf = <T>(input: ReadonlyArray<T>): ReadonlyArray<T> => {
  try {
    return positions(input, item => item)
  } catch {
    throw malformed('expected a dense list of own data properties')
  }
}

const valuesOf = (values: Readonly<Record<string, Expr<never, unknown>>>) => {
  const entries: Array<readonly [string, Node.Node]> = []
  try {
    if (!isPlainObject(values)) throw malformed('values')
    for (const key of ownKeys(values)) {
      const value = dataOf(values, key)
      if (typeof key !== 'string' || !isExpr(value)) throw malformed('values')
      entries.push([key, nodeOf(value)])
    }
  } catch {
    throw malformed('expected a record of expressions as own data properties')
  }
  return entries
}

// A consumer with only a committed step can discharge its Schemas. A
// decider or a caller's own facts may depend on stronger assumptions,
// even when only the admission or a shared subproof used them.
const bySchema = ({ asked, untold, schemas }: Step): boolean => {
  if (asked.admission !== 0 || asked.values !== 0) return false
  if (Option.isNone(untold)) return true
  return untold.value.every(source => {
    const roots = schemaRoots.get(source)
    return (
      roots !== undefined &&
      roots.every(([at, schema]) =>
        schemas.assumptions.some(
          slice => slice._tag === 'Schema' && slice.at[0] === at[0] && slice.schema === schema,
        ),
      )
    )
  })
}

const sourcesOf = (facts: FactSources<never>): ReadonlyArray<FactSource<never>> =>
  freeze(isList(facts) ? itemsOf(facts) : [facts])

// Freeze the actions nextWith follows, guard fallbacks included. Nodes and their
// path segments are already frozen. Witnesses may belong to a caller and are never run.
const fixedAction = (plan: Plan<unknown>): Plan<unknown> => {
  if (Plan.$is('KeepWhile')(plan)) {
    freeze(plan.evidence)
    fixedAction(plan.otherwise)
  }
  if (Plan.$is('Update')(plan)) freeze(plan.change)
  return freeze(plan)
}

const snapshotBudget = (raw?: Budget): Budget => {
  if (raw === undefined) return {}
  const questions = partOf(raw, 'questions')
  const millis = partOf(raw, 'millis')
  return freeze({
    ...(questions === undefined ? {} : { questions }),
    ...(millis === undefined ? {} : { millis }),
  })
}

const boundedBudget = ({ questions, millis }: Budget): Budget => ({
  ...(questions === undefined ? {} : { questions: givenBound('budget.questions', questions) }),
  ...(millis === undefined ? {} : { millis: givenMillis('budget.millis', millis) }),
})

/**
 * The plan for every transition in `transitions` against every value in
 * `values` (a record or a tuple of expressions over the state,
 * `Path.from(State)`), as one row per transition with a plan per value in the
 * shape `values` has, and the report of what planning cost. Pairs share what
 * they find: whether a step admits anything is asked once per transition, and
 * a part of a value shown kept by a step (a total, a parity) is kept for every
 * value that holds it, so a decider is asked about a part held by several
 * values once per step.
 */
export const plans = <const V extends Values, T extends AnyStep<NoInfer<StateOf<V>>>, R = never>(
  over: { readonly transitions: ReadonlyArray<T>; readonly values: V },
  options: PlansOptions<NoInfer<T>, R> = {},
): Effect.Effect<Plans<T, V>, never, R> => {
  const steps = partOf(over, 'transitions')
  const rawValues = partOf(over, 'values')
  if (steps === undefined || rawValues === undefined) throw malformed('transitions and values')
  const transitions = itemsOf(steps).map(given => ownTransition(given))
  const valuesIsTuple = isTuple(rawValues)
  const entries: ReadonlyArray<readonly [PropertyKey, Node.Node]> = valuesIsTuple
    ? itemsOf(rawValues).map((value, at) => [at, nodeOf(value)] as const)
    : valuesOf(rawValues)
  const decide = partOf(options, 'decide')
  const factsOf = partOf(options, 'facts')
  const budget = snapshotBudget(partOf(options, 'budget'))
  return Effect.gen(function* () {
    const counted = new Map<string, number>()
    for (const [, node] of entries)
      for (const key of partKeys(node)) counted.set(key, (counted.get(key) ?? 0) + 1)
    const batch: Batch<R> = {
      decide,
      budget: boundedBudget(budget),
      shared: new Set(Array.from(counted).flatMap(([key, n]) => (n > 1 ? [key] : []))),
      questions: 0,
      millis: 0,
    }
    const pairs: Record<Stage, number> = { footprints: 0, rules: 0, decider: 0, none: 0 }
    const undecided: Array<Undecided<T>> = []
    const rows: Array<Row<T, V>> = []
    for (const transition of transitions) {
      const facts =
        factsOf === undefined ? Option.none() : Option.some(sourcesOf(factsOf(transition)))
      const step = stepOf(transition, facts)
      const planned: Array<readonly [PropertyKey, Planned<unknown>]> = []
      for (const [key, node] of entries) {
        const { plan, stage } = yield* planPair(batch, step, node)
        pairs[stage]++
        planned.push([key, freeze({ term: node, plan: fixedAction(plan), stage })])
        if (Plan.$is('Evaluate')(plan) && plan.reason._tag === 'Undecided')
          undecided.push({ transition, key, reason: plan.reason.detail })
      }
      const row = {
        transition,
        admission: step.admission ?? Admission.Possible(),
        // Each term was paired with its answer at the original key, restoring the mapped type.
        plans: freeze(
          valuesIsTuple ? planned.map(([, each]) => each) : Object.fromEntries(planned),
        ) as Row<T, V>['plans'],
        questions: { ...step.asked },
      }
      rows.push(bySchema(step) ? made('schema-row', row) : freeze(row))
    }
    return made('change-plans', {
      rows: freeze(rows),
      report: {
        pairs,
        questions: {
          admission: rows.reduce((sum, row) => sum + row.questions.admission, 0),
          values: rows.reduce((sum, row) => sum + row.questions.values, 0),
        },
        millis: batch.millis,
        undecided,
      },
    })
  })
}

/**
 * The plan for one step of `transition` against `derived`, an expression over
 * its state (`Path.from(State)`): `plans` of the one pair. Footprints answer
 * `Keep` without reading a term, as does a guard nothing passes; a reordering
 * against a value that reads only how many rows a list holds, an integer term
 * whose linear form the step does not change, a total over keyed rows under a
 * transfer between two keys shown held and apart, and a value whose every
 * reached part is one of these are `Keep`; a comparison of a path the step
 * moves one way is `KeepWhile`; then `decide` is asked, over integers only; a
 * fold over a keyed list changed row by row is `Update` by its rows; integer
 * arithmetic whose change can be carried through its operators is `Update`
 * by a term; anything else is `Evaluate`.
 */
export const plan = <State, Input, Emit, Supplied, A, R = never>(
  transition: Transition<State, Input, Emit, Supplied>,
  derived: Expr<NoInfer<State>, A>,
  options: PlanOptions<NoInfer<TransitionEnv<State, Input, Supplied>>, R> = {},
): Effect.Effect<Plan<A>, never, R> => {
  const rawFacts = partOf(options, 'facts')
  const facts = rawFacts === undefined ? undefined : sourcesOf(rawFacts)
  const decide = partOf(options, 'decide')
  return Effect.map(
    plans(
      { transitions: [transition], values: [derived] as const },
      {
        ...(facts === undefined ? {} : { facts: () => facts }),
        ...(decide === undefined ? {} : { decide }),
      },
    ),
    ({ rows: [row] }) => row!.plans[0].plan,
  )
}

/** What `next` needs of one step to apply a plan. */
export interface Next<A> {
  /** What the value held before the step. */
  readonly held: A
  /** The step's environment `{ state, input, supplied }` before it commits, which an `Update` by a term reads. */
  readonly before: unknown
  /** The value evaluated after the step. */
  readonly evaluate: () => A
  /** The value moved by the step's row changes of the list `list` (a keeper from `Kept.fromExpr`); where none is given, it is evaluated. */
  readonly rows?: (list: ReadonlyArray<string>) => A
}

/** Whether `before` holds every root slice (other than `held`) read by `node` as an own enumerable data property. */
const hasRequiredSlices = (node: Node.Node, before: Readonly<Record<string, unknown>>): boolean =>
  Node.$match(node, {
    Lit: () => true,
    Path: ({ bound, segments }) => {
      if (bound !== undefined) return true
      const root = segments[0]
      if (root === undefined || root === 'held') return true
      const desc = Object.getOwnPropertyDescriptor(before, root)
      return (
        desc !== undefined &&
        desc.enumerable === true &&
        'value' in desc &&
        desc.value !== undefined
      )
    },
    Call: ({ args }) => args.every(arg => hasRequiredSlices(arg, before)),
    If: ({ cond, then, otherwise }) =>
      hasRequiredSlices(cond, before) &&
      hasRequiredSlices(then, before) &&
      hasRequiredSlices(otherwise, before),
    Match: ({ on, cases, otherwise }) =>
      hasRequiredSlices(on, before) &&
      cases.every(([, arm]) => hasRequiredSlices(arm, before)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => hasRequiredSlices(arm, before),
      }),
    Rows: rows =>
      hasRequiredSlices(Node.rowsSource(rows.over), before) &&
      Node.rowsBody(rows).every(part => hasRequiredSlices(part, before)),
    Opaque: () => false,
  })

/** Build a shallow own-property copy of a plain `before` object without invoking accessors. */
const withHeld = (
  before: Readonly<Record<string, unknown>>,
  held: unknown,
): Readonly<Record<string, unknown>> => {
  const env: Record<string, unknown> = {}
  for (const key of Object.keys(before)) {
    const desc = Object.getOwnPropertyDescriptor(before, key)
    if (desc !== undefined && desc.enumerable === true) {
      Object.defineProperty(env, key, desc)
    }
  }
  Object.defineProperty(env, 'held', {
    value: held,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return env
}

const nextWith = <A>(plan: Plan<A>, step: Next<A>): A => {
  // A switch over every action, not `$match`, whose `Unify` of a generic `A` is not `A`.
  switch (plan._tag) {
    case 'Keep':
      return step.held
    case 'KeepWhile': {
      const hasBefore = isPlainObject(step.before)
      if (KeepCondition.$is('Region')(plan.evidence) && !hasBefore) {
        return nextWith(plan.otherwise, step)
      }
      const before: Readonly<Record<string, unknown>> = hasBefore ? step.before : {}
      if (!hasRequiredSlices(plan.when, before)) return nextWith(plan.otherwise, step)
      const env = hasBefore ? withHeld(before, step.held) : { held: step.held }
      return evalNode(plan.when, env) === true ? step.held : nextWith(plan.otherwise, step)
    }
    case 'Evaluate':
      return step.evaluate()
    case 'Update':
      switch (plan.change._tag) {
        case 'Rows':
          return step.rows === undefined ? step.evaluate() : step.rows(plan.change.list)
        case 'Term': {
          const amount = evalNode(plan.change.by, step.before)
          if (typeof step.held !== 'number' || typeof amount !== 'number')
            throw new Error(
              `[metakit] Change.next: the plan's term gave ${String(amount)} to add to ${String(step.held)}, not integers`,
            )
          // The planner makes a term only for an integer value, so `A` is a number here.
          return (step.held + amount) as A
        }
      }
  }
}

/**
 * What a derived value holds after a step its plan answered: what it held
 * where the plan keeps it, the value moved by the step's change where it
 * updates it, and the value evaluated afresh otherwise. The one function a
 * runtime calls to follow a plan. An `Update` by a term throws only on an
 * environment no Schema decoded, as a defect: the plan showed every part in
 * the safe range on every admitted step.
 */
export const next = <A>(plan: Plan<A>, step: Next<A>): A => {
  const held = step.held
  const before = step.before
  const evaluate = step.evaluate
  const rows = step.rows
  return nextWith(plan, { held, before, evaluate, ...(rows === undefined ? {} : { rows }) })
}
