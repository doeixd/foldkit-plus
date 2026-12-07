/**
 * Change plans (`@doeixd/metakit/change`): what one step of a transition does
 * to a derived value, decided from their definitions before either runs.
 *
 * A plan is one of five answers, each with the evidence it rests on:
 * `Unaffected` (the step writes nothing the value reads), `Preserved` (it
 * writes what the value reads and the value is the same after), `Conditional`
 * (unchanged when the value held is `stable`, else evaluate it), `Delta` (keep
 * it from the row changes of one list, `@doeixd/metakit/kept`) and
 * `Recompute`, with its reason. It is decided cheapest first: footprints,
 * then the step's writes put in place of what they write and read by the
 * property tables and the facts a caller hands in (`Abstract.facts`), and a
 * decider (`Prove.changeDecider`) only for what those leave. A plan claims
 * nothing of a step that was refused.
 */
import { Data, Effect, Option, type Schema } from 'effect'
import { exact, linearForm, sameForm, integral, type LinearForm } from './changeLinear.js'
import { disjoint, of as footprintOf, ofState, readsOf, segmentsOf, writeOf } from './footprint.js'
import type { Reads, Writes } from './footprint.js'
import { declaredKeyOfList } from './footprintWalk.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import type { FactSource, FactSources, Receipt } from './ops/factSource.js'
import { gteOp, lteOp } from './ops/ord.js'
import type { Expr } from './path.js'
import { EVERY } from './pathSegments.js'
import type { Direction } from './properties.js'
import type { Transition, TransitionEnv } from './transitionShape.js'
import * as Verdict from './verdict.js'

export type { LinearForm } from './changeLinear.js'

/** Why a value is the same after the step as before. */
export type Preservation = Data.TaggedEnum<{
  /** Its linear form over exact integers is one before and after: a reader recomputes both. */
  Linear: { readonly before: LinearForm; readonly after: LinearForm }
  /** The step only reorders `lists`, and the value reads which rows they hold, not their order. */
  Permutation: { readonly lists: ReadonlyArray<ReadonlyArray<string>> }
  /** A decider showed that no admitted step changes it. */
  Decided: { readonly evidence: Option.Option<Verdict.ProofEvidence> }
}>

export const Preservation = /* @__PURE__ */ Data.taggedEnum<Preservation>()

/** How a threshold stays put: the step moves `read` one way, and the comparison is monotone in it. */
export interface Monotone {
  /** The state path the comparison reads and the step writes. */
  readonly read: ReadonlyArray<string>
  /** Which way every admitted step moves it, from `num.add`'s or `num.sub`'s monotone row and the sign of the amount. */
  readonly moves: Direction
  /** The comparison, whose monotone row in that side decides which answer stays. */
  readonly comparison: Node.CoreOpId
}

/** Why a value must be evaluated again. */
export type Reason = Data.TaggedEnum<{
  /** The step writes what it reads, and no rule shows it unchanged. */
  Reaches: { readonly detail: string }
  /** A decider found an admitted step that changes it. */
  Witness: { readonly env: unknown }
  /** A decider could not answer (its own unknown, a timeout, an operation it does not read). */
  Undecided: { readonly detail: string }
}>

export const Reason = /* @__PURE__ */ Data.taggedEnum<Reason>()

/** What one step of a transition does to a derived value, and the evidence for it. */
export type Plan = Data.TaggedEnum<{
  Unaffected: { readonly writes: Writes<'state'>; readonly reads: Reads<'state'> }
  Preserved: { readonly by: Preservation; readonly receipt: Receipt }
  /** Unchanged where the value held before the step is `stable`; otherwise evaluate it. */
  Conditional: { readonly stable: boolean; readonly by: Monotone; readonly receipt: Receipt }
  /** Kept from the row changes of the keyed list at `source` (`Kept.fromExpr` of the value). */
  Delta: { readonly source: ReadonlyArray<string> }
  Recompute: { readonly reason: Reason }
}>

export const Plan = /* @__PURE__ */ Data.taggedEnum<Plan>()

/**
 * The one question a decider answers: is there a state and an input, admitted
 * by `given`, where `before` and `after` have different outcomes (a value, a
 * null, or a refusal with its reason)? Both read `{ state, input, supplied }`;
 * `after` is `before` with each written path put in place of the value the
 * step writes there. `True` is none, `False` names one, `Unknown` is neither.
 */
export interface Question {
  readonly state: Schema.Top
  readonly input: Option.Option<Schema.Top>
  readonly given: Node.Node
  readonly before: Node.Node
  readonly after: Node.Node
}

/** Answers a `Question`; every call must end within its own bound (`Prove.changeDecider`'s timeout). */
export type Decider<R = never> = (question: Question) => Effect.Effect<Verdict.Verdict, never, R>

export interface PlanOptions<Env, R> {
  /** What is known of the environment without its values, over `{ state, input }` (`Abstract.facts`). */
  readonly facts?: FactSources<Env>
  /** Asked only where footprints, the property tables and the facts decide nothing, and only over integers. */
  readonly decide?: Decider<R>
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

const lit = (value: number): Node.Node => Node.Lit({ value })

const isList = <T>(value: T | ReadonlyArray<T>): value is ReadonlyArray<T> => Array.isArray(value)

const sourcesOf = <Env>(facts: FactSources<Env>): ReadonlyArray<FactSource<Env>> =>
  isList(facts) ? facts : [facts]

/** A receipt naming what the first source to show `condition` true assumed, or none. */
const proves = <Env>(
  facts: ReadonlyArray<FactSource<Env>>,
  condition: Node.Node,
): Option.Option<Receipt> =>
  Option.map(
    Option.fromUndefinedOr(facts.find(source => Verdict.isTrue(source.decide(condition)))),
    source => ({ assumptions: source.assumptions, applied: [], leftAlone: [] }),
  )

/** The sources, told that the guard of an admitted step holds. */
const admitted = <Env>(
  facts: ReadonlyArray<FactSource<Env>>,
  guard: Node.Node,
): ReadonlyArray<FactSource<Env>> => facts.map(source => source.narrow?.(guard, true) ?? source)

/**
 * Every read of the environment and every operation in `node`, each once;
 * with `all`, every node, through conditions and folds too.
 */
const subterms = (node: Node.Node, all = false): ReadonlyArray<Node.Node> => {
  const out = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (out.has(current)) return
    if (all || Node.$is('Path')(current) || Node.$is('Call')(current)) out.add(current)
    if (Node.$is('Call')(current)) current.args.forEach(visit)
    if (!all) return
    if (Node.$is('If')(current)) [current.cond, current.then, current.otherwise].forEach(visit)
    if (Node.$is('Match')(current)) {
      visit(current.on)
      current.cases.forEach(([, arm]) => visit(arm))
      Option.map(current.otherwise, visit)
    }
    if (Node.$is('Rows')(current)) {
      visit(Node.rowsSource(current.over))
      Node.rowsBody(current).forEach(visit)
    }
  }
  visit(node)
  return Array.from(out)
}

const text = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const startsWith = (place: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean =>
  prefix.length <= place.length && prefix.every((segment, at) => place[at] === segment)

const isMembership = (place: Reads<'state'>['must'][number], length: number): boolean => {
  const last = place[length]
  return (
    place.length === length + 1 &&
    last !== undefined &&
    typeof last !== 'string' &&
    last._tag === 'Membership'
  )
}

/** One write of a transition, as the rules read it. */
interface Written {
  readonly target: ReadonlyArray<string>
  readonly value: { readonly node: Node.Node }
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
const threshold = <Env>(
  node: Node.Node,
  write: Written,
  facts: ReadonlyArray<FactSource<Env>>,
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

/**
 * The plan for one step of `transition` against `derived`, an expression over
 * its state (`Path.from(State)`). Footprints answer `Unaffected` without
 * reading a term; a reordering against a value that reads only which rows a
 * list holds is `Preserved`; with the step's writes put in place of what they
 * write, an integer term whose linear form does not change (each part shown
 * within the safe range by `facts`) is `Preserved`, and a comparison of a
 * path the step moves one way is `Conditional`; then `decide` is asked, over
 * integers only; a fold over a keyed list is `Delta`; anything else is
 * `Recompute`.
 */
export const plan = <State, Input, Emit, Supplied, R = never>(
  transition: Transition<State, Input, Emit, Supplied>,
  derived: Expr<NoInfer<State>, unknown>,
  options: PlanOptions<NoInfer<TransitionEnv<State, Input, Supplied>>, R> = {},
): Effect.Effect<Plan, never, R> =>
  Effect.suspend(() => {
    const recompute = (reason: Reason) => Effect.succeed(Plan.Recompute({ reason }))
    if (Option.isNone(transition.stateSchema))
      return recompute(
        Reason.Reaches({ detail: 'the transition carries no state Schema to read the value over' }),
      )
    const state = transition.stateSchema.value
    const reads = readsOf(derived, state)
    const writes = ofState(footprintOf(transition)).writes
    if (disjoint(writes, reads)) return Effect.succeed(Plan.Unaffected({ writes, reads }))

    const read = [...reads.must, ...Option.getOrElse(reads.may, () => [])]
    if (Option.isNone(reads.may))
      return recompute(Reason.Reaches({ detail: 'the value holds a read nothing declares' }))
    const reaching = transition.writes.filter(write => !disjoint(writeOf(write), reads))
    const readsOfTarget = (target: ReadonlyArray<string>) =>
      read.filter(place => {
        const segments = segmentsOf(place)
        return startsWith(segments, target) || startsWith(target, segments)
      })

    // A reordering, against a value that reads only which rows the list holds.
    if (
      reaching.length > 0 &&
      reaching.every(
        write =>
          reorders(write) &&
          readsOfTarget(write.target).every(place => isMembership(place, write.target.length)),
      )
    )
      return Effect.succeed(
        Plan.Preserved({
          by: Preservation.Permutation({ lists: reaching.map(write => write.target) }),
          receipt: emptyReceipt,
        }),
      )

    // Each written path the value reads as a leaf, put in place of what it reads there.
    const targets = new Set(reaching.map(write => text(write.target)))
    // An opaque term reads the environment past any substitution; a value that is a bare
    // read of a written field is the written value itself, which arithmetic may store as 0
    // where the field held -0, so it is evaluated (it costs a read).
    const substitutable =
      !Node.$is('Path')(derived.node) &&
      targets.size === reaching.length &&
      !subterms(derived.node, true).some(Node.$is('Opaque')) &&
      reaching.every(write =>
        readsOfTarget(write.target).every(
          place =>
            place.every(segment => typeof segment === 'string' && segment !== EVERY) &&
            text(segmentsOf(place)) === text(write.target),
        ),
      )
    const facts = Option.map(Option.fromUndefinedOr(options.facts), known =>
      admitted(sourcesOf(known), transition.when.node),
    )
    const before = Node.prefix(derived.node, ['state'])
    const delta = (): Option.Option<Plan> =>
      Option.flatMap(keptSource(derived.node), source =>
        reaching.every(write => startsWith(write.target, source))
          ? Option.some(Plan.Delta({ source }))
          : Option.none(),
      )

    if (!substitutable)
      return Effect.succeed(
        Option.getOrElse(delta(), () =>
          Plan.Recompute({
            reason: Reason.Reaches({
              detail:
                'the step writes a part of what the value reads, or a whole it reads a part of',
            }),
          }),
        ),
      )

    const values = new Map(
      reaching.map(write => [text(['state', ...write.target]), write.value.node] as const),
    )
    const after = Node.substitutePaths(before, segments =>
      Option.fromUndefinedOr(values.get(text(segments))),
    )

    // An integer term whose linear form the step does not change, each part shown in range.
    const linear = Option.flatMap(facts, known =>
      Option.flatMap(Option.all([linearForm(before), linearForm(after)]), ([was, is]) => {
        if (!sameForm(was, is) || !exact(before) || !exact(after)) return Option.none()
        const ranged = Option.all(
          [...subterms(before), ...subterms(after)].flatMap(part => [
            proves(known, call(gteOp, part, lit(-MAX))),
            proves(known, call(lteOp, part, lit(MAX))),
          ]),
        )
        return Option.map(ranged, receipts =>
          Plan.Preserved({
            by: Preservation.Linear({ before: was, after: is }),
            receipt: merge(receipts),
          }),
        )
      }),
    )
    if (Option.isSome(linear)) return Effect.succeed(linear.value)

    // A threshold the step moves toward one answer.
    const unwritten = (side: Node.Node) =>
      disjoint(writes, readsOf(wrap<State, unknown>(side), state))
    const conditional = Option.flatMap(facts, known =>
      reaching.length === 1
        ? threshold(derived.node, reaching[0]!, known, unwritten)
        : Option.none(),
    )
    if (Option.isSome(conditional)) return Effect.succeed(conditional.value)

    const fallback = (reason: Reason): Plan =>
      Option.getOrElse(delta(), () => Plan.Recompute({ reason }))
    const decide = options.decide
    if (decide === undefined || !exact(before) || !exact(after))
      return Effect.succeed(
        fallback(
          Reason.Reaches({
            detail:
              decide === undefined
                ? 'no rule shows the value unchanged, and no decider was given'
                : 'the value or what the step writes is not over integers alone',
          }),
        ),
      )
    return Effect.map(
      decide({
        state,
        input: transition.inputSchema,
        given: transition.when.node,
        before,
        after,
      }),
      verdict =>
        Verdict.match(verdict, {
          True: ({ evidence }) =>
            Plan.Preserved({ by: Preservation.Decided({ evidence }), receipt: emptyReceipt }),
          False: ({ witness }) => fallback(Reason.Witness({ env: Option.getOrUndefined(witness) })),
          Unknown: ({ reason }) => fallback(Reason.Undecided({ detail: reason })),
        }),
    )
  })

/**
 * What a derived value holds after a step its plan answered, given what it
 * held before: it is evaluated only where the plan says to. A runtime that
 * keeps a `Delta` value moves it by its row changes instead
 * (`Kept.fromExpr`); `follow`, which keeps nothing, evaluates it.
 */
export const follow = <A>(plan: Plan, held: A, evaluate: () => A): A => {
  const keeps = Plan.$match(plan, {
    Unaffected: () => true,
    Preserved: () => true,
    Conditional: ({ stable }) => held === stable,
    Delta: () => false,
    Recompute: () => false,
  })
  return keeps ? held : evaluate()
}
