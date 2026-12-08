/**
 * How a change plan is decided, cheapest first, and what a set of plans
 * shares: whether a step admits anything is asked once per transition, a part
 * of a value shown kept by a step is kept for every value that holds it, and
 * the decider is asked about at most `budget` pairs.
 */
import { Duration, Effect, Option, type Schema } from 'effect'
import { exact, integral, linearForm, sameForm } from './changeLinear.js'
import { keptByKeys } from './changeRows.js'
import {
  childrenOf,
  conjunctsOf,
  emptyReceipt,
  isMembership,
  keptSource,
  lit,
  merge,
  ranged,
  call,
  reorders,
  startsWith,
  subterms,
  text,
  threshold,
} from './changeRules.js'
import {
  Plan,
  Preservation,
  Reason,
  type Decider,
  type Part,
  type Question,
  type Stage,
} from './changeShape.js'
import { carried } from './changeShift.js'
import { disjoint, of as footprintOf, ofState, readsOf, segmentsOf, writeOf } from './footprint.js'
import type { Reads, Writes } from './footprint.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { wrap } from './ops/core.js'
import { Assumption, assumptionCondition } from './ops/factSource.js'
import type { FactSource, Receipt } from './ops/factSource.js'
import { EVERY } from './pathSegments.js'
import type { Transition } from './transitionShape.js'
import * as Verdict from './verdict.js'

/** What a plan reads of a transition over `State`: every `Transition<State, …>` is one. */
export type Planning<State> = Pick<
  Transition<State, never, unknown, never>,
  'when' | 'writes' | 'emits' | 'accepts' | 'stateSchema'
> & {
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

/** A transition over any state, as a step reads it once its pairs are planned. */
type AnyPlanning = Pick<
  Transition<never, never, unknown, never>,
  'when' | 'writes' | 'emits' | 'accepts'
> & {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

/** What the planner holds across a set of pairs: the decider, its budget, what it was asked. */
export interface Batch<R> {
  readonly decide: Decider<R> | undefined
  /** The most pairs the decider is asked about. */
  readonly budget: number
  /** Keys of the parts more than one value holds: the decider is asked about these apart. */
  readonly shared: ReadonlySet<string>
  pairs: number
  questions: number
  millis: number
}

interface Proof {
  readonly by: Preservation
  readonly receipt: Receipt
}

/** What is known of one part of a value under one step. */
interface Known {
  reached?: boolean
  rules?: Option.Option<Proof>
  decided?: Option.Option<Proof>
  verdict?: Verdict.Verdict
}

/** One transition, as every pair of it reads it. */
export interface Step {
  readonly transition: AnyPlanning
  readonly writes: Writes<'state'>
  /** The facts, told each conjunct of the guard holds; none where none were given. */
  readonly facts: Option.Option<ReadonlyArray<FactSource<never>>>
  /** The facts as given, which decide whether the guard can hold at all. */
  readonly untold: Option.Option<ReadonlyArray<FactSource<never>>>
  readonly conjuncts: ReadonlyArray<Node.Node>
  /**
   * What the decider is told of the guard: its conjuncts over integers only,
   * which an admitted step holds true. A conjunct over reals is left out,
   * since a decider reading reals could find it unsatisfiable where a float
   * passes it; a weaker guard only asks more.
   */
  readonly given: Node.Node
  /** What a proof from the state's and the step's Schemas assumes. */
  readonly schemas: Receipt
  /** Whether the step admits nothing, once asked: the plan that says so and who answered. */
  admission?: Option.Option<Answer>
  readonly known: Map<string, Known>
}

const schemaAssumption = (at: string, scope: 'decoded' | 'step-input') => (schema: Schema.Top) =>
  Assumption.Schema({
    at: [at],
    schema,
    label: Option.none(),
    scope,
    condition: assumptionCondition(scope),
  })

const isTrue = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === true

export const stepOf = (
  transition: AnyPlanning,
  facts: Option.Option<ReadonlyArray<FactSource<never>>>,
): Step => {
  const conjuncts = conjunctsOf(transition.when.node)
  return {
    transition,
    writes: ofState(footprintOf(transition)).writes,
    facts: Option.map(facts, known =>
      known.map(source =>
        conjuncts.reduce((told, conjunct) => told.narrow?.(conjunct, true) ?? told, source),
      ),
    ),
    untold: facts,
    conjuncts,
    given: Option.getOrElse(
      Option.fromUndefinedOr(
        conjuncts
          .filter(conjunct => exact(conjunct) && !isTrue(conjunct))
          .reduce<Node.Node | undefined>(
            (all, conjunct) => (all === undefined ? conjunct : call(andOp, all, conjunct)),
            undefined,
          ),
      ),
      () => lit(true),
    ),
    schemas: {
      assumptions: [
        ...Option.toArray(Option.map(transition.stateSchema, schemaAssumption('state', 'decoded'))),
        ...Option.toArray(
          Option.map(transition.inputSchema, schemaAssumption('input', 'step-input')),
        ),
        ...Option.toArray(
          Option.map(transition.suppliedSchema, schemaAssumption('supplied', 'step-input')),
        ),
      ],
      applied: [],
      leftAlone: [],
    },
    known: new Map(),
  }
}

/** One pair being planned: whether it has spent a unit of the decider's budget. */
interface Pair {
  asked: boolean
}

const ask = <R>(
  batch: Batch<R>,
  step: Step,
  pair: Option.Option<Pair>,
  state: Schema.Top,
  before: Node.Node,
  after: Node.Node,
): Effect.Effect<Verdict.Verdict, never, R> =>
  Effect.suspend(() => {
    const decide = batch.decide
    if (decide === undefined) return Effect.succeed(Verdict.Unknown('no decider was given'))
    if (Option.isSome(pair) && !pair.value.asked) {
      if (batch.pairs >= batch.budget)
        return Effect.succeed(
          Verdict.Unknown(`the budget of ${batch.budget} pairs for the decider is spent`),
        )
      batch.pairs++
      pair.value.asked = true
    }
    batch.questions++
    const question: Question = {
      state,
      input: step.transition.inputSchema,
      given: step.given,
      before,
      after,
    }
    return Effect.map(Effect.timed(decide(question)), ([took, verdict]) => {
      batch.millis += Duration.toMillis(took)
      return verdict
    })
  })

/** Whether the step admits nothing: the facts show its guard false, or the decider finds no state and input that pass it. */
const admission = <R>(batch: Batch<R>, step: Step, state: Schema.Top) =>
  Effect.gen(function* () {
    if (step.admission !== undefined) return step.admission
    const guard = step.transition.when.node
    const refuted = Option.flatMap(step.untold, facts =>
      Option.fromUndefinedOr(facts.find(source => Verdict.isFalse(source.decide(guard)))),
    )
    let found = Option.map(refuted, (source): Answer => ({
      plan: Plan.NeverAdmitted({
        evidence: Option.fromUndefinedOr(source.evidence),
        receipt: { assumptions: source.assumptions, applied: [], leftAlone: [] },
      }),
      stage: 'rules',
    }))
    // A guard with no conjunct over integers tells the decider nothing; it is not asked about.
    if (Option.isNone(found) && batch.decide !== undefined && !isTrue(step.given)) {
      const verdict = yield* ask(batch, step, Option.none(), state, lit(true), lit(false))
      if (Verdict.isTrue(verdict))
        found = Option.some({
          plan: Plan.NeverAdmitted({ evidence: verdict.evidence, receipt: step.schemas }),
          stage: 'decider',
        })
    }
    step.admission = found
    return found
  })

/** A plan and the step that answered it. */
export interface Answer {
  readonly plan: Plan
  readonly stage: Stage
}

/** The plan for one pair: `derived` is over the state's root. */
export const planPair = <R>(
  batch: Batch<R>,
  step: Step,
  derived: Node.Node,
): Effect.Effect<Answer, never, R> =>
  Effect.gen(function* () {
    const pair: Pair = { asked: false }
    const answer = (plan: Plan, stage: Stage): Answer => ({ plan, stage })
    const recompute = (reason: Reason) => answer(Plan.Recompute({ reason }), 'none')
    const { writes, transition } = step
    if (Option.isNone(transition.stateSchema))
      return recompute(
        Reason.Reaches({ detail: 'the transition carries no state Schema to read the value over' }),
      )
    const state = transition.stateSchema.value
    const readsAt = (node: Node.Node): Reads<'state'> =>
      readsOf(wrap<unknown, unknown>(node), state)
    const reads = readsAt(derived)
    if (disjoint(writes, reads)) return answer(Plan.Unaffected({ writes, reads }), 'footprints')
    if (Option.isNone(reads.may))
      return recompute(Reason.Reaches({ detail: 'the value holds a read nothing declares' }))

    const never = yield* admission(batch, step, state)
    if (Option.isSome(never)) return never.value

    const reaching = transition.writes.filter(write => !disjoint(writeOf(write), reads))
    const readList = (of: Reads<'state'>) => [...of.must, ...Option.getOrElse(of.may, () => [])]
    const readsOfTarget = (of: Reads<'state'>, target: ReadonlyArray<string>) =>
      readList(of).filter(place => {
        const segments = segmentsOf(place)
        return startsWith(segments, target) || startsWith(target, segments)
      })

    // A reordering, against a value that reads only which rows the list holds.
    if (
      reaching.length > 0 &&
      reaching.every(
        write =>
          reorders(write) &&
          readsOfTarget(reads, write.target).every(place =>
            isMembership(place, write.target.length),
          ),
      )
    )
      return answer(
        Plan.Preserved({
          by: Preservation.Permutation({ lists: reaching.map(write => write.target) }),
          receipt: emptyReceipt,
        }),
        'rules',
      )

    const knownOf = (node: Node.Node): Known => {
      const key = Node.key(node)
      let known = step.known.get(key)
      if (known === undefined) {
        known = {}
        step.known.set(key, known)
      }
      return known
    }
    const reached = (node: Node.Node): boolean => {
      const known = knownOf(node)
      known.reached ??= !disjoint(writes, readsAt(node))
      return known.reached
    }
    // `node` and `node` read after the step, where each written path it reads is read whole.
    // A bare read of a written field is the written value itself, which arithmetic may store
    // as 0 where the field held -0, so it is evaluated (it costs a read). An opaque part reads
    // past any substitution; `linearForm` and `exact` refuse it.
    const substituted = (node: Node.Node) => {
      if (Node.$is('Path')(node)) return Option.none()
      const at = readsAt(node)
      if (Option.isNone(at.may)) return Option.none()
      const touching = transition.writes.filter(write => !disjoint(writeOf(write), at))
      const whole =
        new Set(touching.map(write => text(write.target))).size === touching.length &&
        touching.every(write =>
          readsOfTarget(at, write.target).every(
            place =>
              place.every(segment => typeof segment === 'string' && segment !== EVERY) &&
              text(segmentsOf(place)) === text(write.target),
          ),
        )
      if (!whole) return Option.none()
      const values = new Map(
        touching.map(write => [text(['state', ...write.target]), write.value.node] as const),
      )
      const before = Node.prefix(node, ['state'])
      const after = Node.substitutePaths(before, segments =>
        Option.fromUndefinedOr(values.get(text(segments))),
      )
      return Option.some({ before, after, values })
    }
    const partsOf = (proofs: ReadonlyArray<readonly [Node.Node, Proof]>): Proof => ({
      by: Preservation.Parts({
        parts: proofs.map(([term, proof]): Part => ({ term, by: proof.by })),
      }),
      receipt: merge(proofs.map(([, proof]) => proof.receipt)),
    })
    const facts = Option.getOrElse(step.facts, () => [])
    const rangedBy = (parts: ReadonlyArray<Node.Node>) =>
      Option.isNone(step.facts) ? Option.none() : ranged(facts, parts)

    /** Whether the rules show `node` (reached by the step) keeps its outcome: whole, then by its parts. */
    const byRules = (node: Node.Node): Option.Option<Proof> => {
      const known = knownOf(node)
      if (known.rules !== undefined) return known.rules
      known.rules = Option.none()
      const linear = (): Option.Option<Proof> =>
        Option.flatMap(substituted(node), ({ before, after }) =>
          Option.flatMap(Option.all([linearForm(before), linearForm(after)]), ([was, is]) =>
            !sameForm(was, is) || !integral(before) || !integral(after)
              ? Option.none()
              : Option.map(
                  rangedBy([...subterms(before), ...subterms(after)]),
                  (receipt): Proof => ({
                    by: Preservation.Linear({ before: was, after: is }),
                    receipt,
                  }),
                ),
          ),
        )
      const rows = (): Option.Option<Proof> => {
        const touching = transition.writes.filter(write => !disjoint(writeOf(write), readsAt(node)))
        return touching.length === 1
          ? Option.map(
              keptByKeys(node, touching[0]!, {
                conjuncts: step.conjuncts,
                facts,
                ranged: rangedBy,
                schemas: step.schemas,
              }),
              ({ receipt, ...evidence }): Proof => ({ by: Preservation.Rows(evidence), receipt }),
            )
          : Option.none()
      }
      const parts = (): Option.Option<Proof> => {
        const children = childrenOf(node).filter(reached)
        if (children.length === 0) return Option.none()
        return Option.map(
          Option.all(children.map(child => Option.map(byRules(child), p => [child, p] as const))),
          partsOf,
        )
      }
      known.rules = Option.orElse(Option.orElse(linear(), rows), parts)
      return known.rules
    }

    /**
     * As `byRules`; then by its parts, where each part it reaches is shown
     * kept already or is held by another value too (and is asked about apart,
     * once for every value); then whole, by the decider.
     */
    const byDecider = (node: Node.Node): Effect.Effect<Option.Option<Proof>, never, R> =>
      Effect.gen(function* () {
        const known = knownOf(node)
        if (known.decided !== undefined) return known.decided
        const rules = byRules(node)
        if (Option.isSome(rules)) return rules
        const shown = (child: Node.Node) =>
          Option.orElse(byRules(child), () => knownOf(child).decided ?? Option.none())
        const children = childrenOf(node).filter(reached)
        if (
          children.length > 0 &&
          children.every(child => batch.shared.has(Node.key(child)) || Option.isSome(shown(child)))
        ) {
          const proofs: Array<readonly [Node.Node, Proof]> = []
          for (const child of children) {
            const proof = Option.isSome(shown(child)) ? shown(child) : yield* byDecider(child)
            if (Option.isNone(proof)) break
            proofs.push([child, proof.value])
          }
          if (proofs.length === children.length) {
            known.decided = Option.some(partsOf(proofs))
            return known.decided
          }
        }
        const sides = Option.filter(
          substituted(node),
          ({ before, after }) => exact(before) && exact(after),
        )
        if (Option.isNone(sides)) {
          known.decided = Option.none()
          return known.decided
        }
        const verdict = yield* ask(
          batch,
          step,
          Option.some(pair),
          state,
          sides.value.before,
          sides.value.after,
        )
        known.verdict = verdict
        known.decided = Verdict.isTrue(verdict)
          ? Option.some({
              by: Preservation.Decided({ evidence: verdict.evidence }),
              receipt: step.schemas,
            })
          : Option.none()
        return known.decided
      })

    const ruled = byRules(derived)
    if (Option.isSome(ruled)) return answer(Plan.Preserved(ruled.value), 'rules')

    // A threshold the step moves toward one answer.
    const unwritten = (side: Node.Node) => disjoint(writes, readsAt(side))
    const conditional = Option.flatMap(step.facts, known =>
      reaching.length === 1 ? threshold(derived, reaching[0]!, known, unwritten) : Option.none(),
    )
    if (Option.isSome(conditional)) return answer(conditional.value, 'rules')

    if (batch.decide !== undefined) {
      const decided = yield* byDecider(derived)
      if (Option.isSome(decided)) return answer(Plan.Preserved(decided.value), 'decider')
    }

    // Kept from the rows of its list.
    const delta = Option.flatMap(keptSource(derived), source =>
      reaching.every(write => startsWith(write.target, source))
        ? Option.some(
            Plan.Delta({
              source,
              // An integer total is exact only for rows the Schema holds to integers.
              receipt:
                Node.$is('Rows')(derived) && derived.fold.id === 'sum'
                  ? step.schemas
                  : emptyReceipt,
            }),
          )
        : Option.none(),
    )
    if (Option.isSome(delta)) return answer(delta.value, 'rules')

    // The change of each written path carried through the value's operators.
    const shift = Option.flatMap(
      Option.filter(substituted(derived), ({ before }) => integral(before) && exact(before)),
      ({ before, after, values }) =>
        Option.flatMap(Option.filter(carried(before, values), exact), by =>
          Option.map(
            rangedBy([...subterms(before), ...subterms(after), ...subterms(by)]),
            receipt => Plan.Shift({ by, receipt }),
          ),
        ),
    )
    if (Option.isSome(shift)) return answer(shift.value, 'rules')

    const verdict = knownOf(derived).verdict
    return recompute(
      verdict === undefined
        ? Reason.Reaches({
            detail:
              batch.decide === undefined
                ? 'no rule shows the value unchanged, and no decider was given'
                : 'no rule shows the value unchanged, and it is not over integers alone',
          })
        : Verdict.match(verdict, {
            True: (): Reason => Reason.Reaches({ detail: 'no rule shows the value unchanged' }),
            False: ({ witness }): Reason => Reason.Witness({ env: Option.getOrUndefined(witness) }),
            Unknown: ({ reason }): Reason => Reason.Undecided({ detail: reason }),
          }),
    )
  })
