/**
 * How a change plan is decided, cheapest first, and what a set of plans
 * shares: whether a step admits anything is asked once per transition, a part
 * of a value shown kept by a step is kept for every value that holds it, and
 * the decider is asked about at most `budget` pairs.
 */
import { Duration, Effect, Option, type Schema } from 'effect'
import { exact, integral, linearForm, sameForm } from './changeLinear.js'
import { keptByKeys, type Written } from './changeRows.js'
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
import { declaredKeyOfList } from './footprintWalk.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { Assumption, assumptionCondition } from './ops/factSource.js'
import type { FactSource, Receipt } from './ops/factSource.js'
import { gteOp, lteOp } from './ops/ord.js'
import { EVERY } from './pathSegments.js'
import type { Direction } from './properties.js'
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

const MAX = Number.MAX_SAFE_INTEGER

const emptyReceipt: Receipt = { assumptions: [], applied: [], leftAlone: [] }

const merge = (receipts: ReadonlyArray<Receipt>): Receipt => ({
  assumptions: Array.from(new Set(receipts.flatMap(r => r.assumptions))),
  applied: receipts.flatMap(r => r.applied),
  leftAlone: [],
})

const call = (op: Node.AnyOp, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op, args })

const lit = (value: unknown): Node.Node => Node.Lit({ value })

const text = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const startsWith = (place: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean =>
  prefix.length <= place.length && prefix.every((segment, at) => place[at] === segment)

/** A receipt naming what the first source to show `condition` true assumed, or none. */
const proves = (
  facts: ReadonlyArray<FactSource<never>>,
  condition: Node.Node,
): Option.Option<Receipt> =>
  Option.map(
    Option.fromUndefinedOr(facts.find(source => Verdict.isTrue(source.decide(condition)))),
    source => ({ assumptions: source.assumptions, applied: [], leftAlone: [] }),
  )

/** A receipt where every part is shown within the safe range (so never null or refused), else none. */
const ranged = (
  facts: ReadonlyArray<FactSource<never>>,
  parts: ReadonlyArray<Node.Node>,
): Option.Option<Receipt> =>
  Option.map(
    Option.all(
      parts.flatMap(part => [
        proves(facts, call(gteOp, part, lit(-MAX))),
        proves(facts, call(lteOp, part, lit(MAX))),
      ]),
    ),
    merge,
  )

/** Every read and every operation of a term, each once. */
const subterms = (node: Node.Node): ReadonlyArray<Node.Node> => {
  const out = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (out.has(current)) return
    if (Node.$is('Path')(current) || Node.$is('Call')(current)) out.add(current)
    if (Node.$is('Call')(current)) current.args.forEach(visit)
  }
  visit(node)
  return Array.from(out)
}

/** The terms an admitted guard holds true: its `and`s taken apart. */
const conjunctsOf = (guard: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(guard) && !Node.isForeign(guard.op) && guard.op.id === 'bool.and'
    ? guard.args.flatMap(conjunctsOf)
    : [guard]

/**
 * The parts of a term whose outcome decides its own: none for a leaf, a fold
 * (its body reads an element) or a custom operation, whose code is not seen
 * and so is not taken to give one answer for one input.
 */
const childrenOf = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Call: ({ op, args }) => (Node.isForeign(op) ? [] : args),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Rows: () => [],
  })

/** The keys of every part of `node` (itself included) whose proof another value could reuse. */
export const partKeys = (node: Node.Node): ReadonlySet<string> => {
  const out = new Set<string>()
  const visit = (current: Node.Node): void => {
    const key = Node.key(current)
    if (out.has(key)) return
    out.add(key)
    childrenOf(current).forEach(visit)
  }
  visit(node)
  return out
}

const isMembership = (place: Reads<'state'>['must'][number], length: number): boolean => {
  const last = place[length]
  return (
    place.length === length + 1 &&
    last !== undefined &&
    typeof last !== 'string' &&
    last._tag === 'Membership'
  )
}

/** A list written as a reordering of itself (`Transition.move`). */
const reorders = (write: Written): boolean => {
  const { node } = write.value
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'arr.move') return false
  const list = node.args[0]
  return (
    list !== undefined &&
    Node.$is('Path')(list) &&
    list.bound === undefined &&
    text(list.segments) === text(['state', ...write.target])
  )
}

/** The fold a value is, over a keyed list path through any `keep`s: what `Kept.fromExpr` keeps. */
const keptSource = (node: Node.Node): Option.Option<ReadonlyArray<string>> => {
  const unwind = (list: Node.Node): Option.Option<ReadonlyArray<string>> => {
    if (Node.$is('Rows')(list) && list.fold.id === 'keep' && Node.RowsOver.$is('List')(list.over))
      return unwind(list.over.list)
    return Node.$is('Path')(list) &&
      list.bound === undefined &&
      declaredKeyOfList(list) !== undefined
      ? Option.some(list.segments)
      : Option.none()
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'arr.count')
    return node.args.length === 1 ? unwind(node.args[0]!) : Option.none()
  if (!Node.$is('Rows')(node) || !Node.RowsOver.$is('List')(node.over)) return Option.none()
  switch (node.fold.id) {
    case 'sum':
      // Only an integer total is the exact total, whatever the order of its rows.
      return Option.exists(node.value, integral) ? unwind(node.over.list) : Option.none()
    case 'count':
    case 'min':
    case 'max':
    case 'any':
    case 'every':
      return unwind(node.over.list)
    default:
      return Option.none()
  }
}

/**
 * A comparison of a written state path with what the step does not write,
 * under a write that moves the path one way by an amount whose sign the
 * facts decide: the answer it moves toward stays.
 */
const threshold = (
  node: Node.Node,
  write: Written,
  facts: ReadonlyArray<FactSource<never>>,
  unwritten: (side: Node.Node) => boolean,
): Option.Option<Plan> => {
  if (!Node.$is('Call')(node) || node.args.length !== 2) return Option.none()
  const comparison = node.op
  if (Node.isForeign(comparison)) return Option.none()
  const order = comparison.properties.monotone
  if (order === undefined || comparison.returns !== 'boolean') return Option.none()
  const at = node.args.findIndex(
    side =>
      Node.$is('Path')(side) &&
      side.bound === undefined &&
      text(side.segments) === text(write.target),
  )
  if (at < 0 || !unwritten(node.args[1 - at]!)) return Option.none()
  const value = write.value.node
  if (!Node.$is('Call')(value) || value.args.length !== 2) return Option.none()
  const arithmetic = value.op
  if (Node.isForeign(arithmetic)) return Option.none()
  const self = (arg: Node.Node | undefined) =>
    arg !== undefined &&
    Node.$is('Path')(arg) &&
    arg.bound === undefined &&
    text(arg.segments) === text(['state', ...write.target])
  // The amount sits where the operation's identity does, so `x op 0` is `x`.
  const identity = arithmetic.properties.identity
  const amountAt = self(value.args[0]) ? 1 : self(value.args[1]) ? 0 : -1
  const fits =
    identity !== undefined &&
    identity.value === 0 &&
    (identity.side === 'both' || (identity.side === 'right') === (amountAt === 1))
  const towards = arithmetic.properties.monotone?.[amountAt]
  if (amountAt < 0 || !fits || towards === undefined) return Option.none()
  const amount = value.args[amountAt]!
  const flip = (direction: Direction): Direction => (direction === 'up' ? 'down' : 'up')
  const signed = Option.orElse(
    Option.map(proves(facts, call(gteOp, amount, lit(0))), receipt => ({
      moves: towards,
      receipt,
    })),
    () =>
      Option.map(proves(facts, call(lteOp, amount, lit(0))), receipt => ({
        moves: flip(towards),
        receipt,
      })),
  )
  return Option.map(signed, ({ moves, receipt }) =>
    Plan.Conditional({
      stable: moves === order[at],
      by: { read: write.target, moves, comparison: comparison.id },
      receipt,
    }),
  )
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
  readonly given: Option.Option<ReadonlyArray<FactSource<never>>>
  readonly conjuncts: ReadonlyArray<Node.Node>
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
    given: facts,
    conjuncts,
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
      given: step.transition.when.node,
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
    const refuted = Option.flatMap(step.given, facts =>
      Option.fromUndefinedOr(facts.find(source => Verdict.isFalse(source.decide(guard)))),
    )
    let found = Option.map(refuted, (source): Answer => ({
      plan: Plan.NeverAdmitted({
        evidence: Option.fromUndefinedOr(source.evidence),
        receipt: { assumptions: source.assumptions, applied: [], leftAlone: [] },
      }),
      stage: 'rules',
    }))
    // A guard that is literally true admits whatever the Schemas do; it is not asked about.
    const trivial = Node.$is('Lit')(guard) && guard.value === true
    if (Option.isNone(found) && batch.decide !== undefined && !trivial) {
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
            !sameForm(was, is) || !exact(before) || !exact(after)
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
