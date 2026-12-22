/**
 * What a set of change plans shares: a transition read once as a `Step`, the
 * decider's budget, and the one place the decider is asked, so that no more
 * questions are put, and none for longer, than the budget allows.
 */
import { Duration, Effect, Option, type Schema } from 'effect'
import { exact } from './passes/shapeExact.js'
import { call, conjunctsOf, lit } from './changeRules.js'
import { Admission, Unchanged, type Decider, type Question } from './changeShape.js'
import { of as footprintOf, ofState } from './footprint.js'
import type { Writes } from './footprint.js'
import { listed } from './acceptedBy.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { Assumption, assumptionCondition } from './ops/factSource.js'
import type { FactSource, Receipt } from './ops/factSource.js'
import { isTransition } from './transitionRecorded.js'
import type { Accepts, Checks, Transition } from './transitionShape.js'
import type { Check } from './valueCheck.js'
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

/** The most the decider is asked across a set of plans; a question past it is not asked. */
export interface Budget {
  /** The most questions, whether a step admits anything among them. */
  readonly questions?: number
  /** The most milliseconds spent waiting on the decider; a question is not begun once they are spent. */
  readonly millis?: number
}

/** What the planner holds across a set of pairs: the decider, its budget, what it was asked. */
export interface Batch<R> {
  readonly decide: Decider<R> | undefined
  readonly budget: Budget
  /** Keys of the parts more than one value holds: the decider is asked about these apart. */
  readonly shared: ReadonlySet<string>
  questions: number
  millis: number
}

export interface Proof {
  readonly by: Unchanged
  readonly receipt: Receipt
}

/** What is known of one part of a value under one step. */
export interface Known {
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
  /** Whether the step admits anything, once asked. */
  admission?: Admission
  /** Questions put to the decider for this transition. */
  readonly asked: { admission: number; values: number }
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

const snapshotOption = <A>(opt: Option.Option<A>): Option.Option<A> =>
  Option.isSome(opt) ? Option.some(opt.value) : Option.none()

/** The checks `accepts` lists for one value, each read once; an error where it lists none that can be read. */
const checksAt = (accepts: Accepts, part: keyof Accepts): Checks =>
  Option.getOrThrowWith(
    // cast: each is a check by the type of `Planning`
    listed(accepts[part], check => check as Check),
    () => new Error(`[metakit] Change: accepts.${part} of a transition is not a list of checks`),
  )

/** Capture a non-MetaKit `Planning` object once so later readers cannot observe flipping getters. */
const snapshotPlanning = (transition: AnyPlanning): AnyPlanning => {
  if (isTransition(transition)) return transition
  const when = transition.when
  const rawWrites = transition.writes
  const writes = Object.freeze(
    Array.from(rawWrites, write =>
      Object.freeze({
        ...write,
        target: Object.freeze(Array.from(write.target, seg => seg)),
      }),
    ),
  )
  const rawEmits = transition.emits
  const emits = Object.freeze(
    Array.from(rawEmits, entry =>
      Object.freeze({
        tag: entry.tag,
        fields: Object.freeze(
          Array.from(entry.fields, pair => Object.freeze([pair[0], pair[1]] as const)),
        ),
        when: snapshotOption(entry.when),
      }),
    ),
  )
  const rawAccepts = transition.accepts
  const accepts = Object.freeze({
    input: checksAt(rawAccepts, 'input'),
    supplied: checksAt(rawAccepts, 'supplied'),
  })
  const stateSchema = snapshotOption(transition.stateSchema)
  const inputSchema = snapshotOption(transition.inputSchema)
  const suppliedSchema = snapshotOption(transition.suppliedSchema)
  return Object.freeze({ when, writes, emits, accepts, stateSchema, inputSchema, suppliedSchema })
}

export const stepOf = (
  rawTransition: AnyPlanning,
  facts: Option.Option<ReadonlyArray<FactSource<never>>>,
): Step => {
  const transition = snapshotPlanning(rawTransition)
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
    asked: { admission: 0, values: 0 },
    known: new Map(),
  }
}

/** Why the budget allows no further question, where it does not. */
const spent = <R>({ budget, questions, millis }: Batch<R>): Option.Option<string> => {
  if (budget.questions !== undefined && questions >= budget.questions)
    return Option.some(`the budget of ${budget.questions} decider questions is spent`)
  if (budget.millis !== undefined && millis >= budget.millis)
    return Option.some(`the budget of ${budget.millis} ms for the decider is spent`)
  return Option.none()
}

export const ask = <R>(
  batch: Batch<R>,
  step: Step,
  about: 'admission' | 'values',
  state: Schema.Top,
  before: Node.Node,
  after: Node.Node,
): Effect.Effect<Verdict.Verdict, never, R> =>
  Effect.suspend(() => {
    const decide = batch.decide
    if (decide === undefined) return Effect.succeed(Verdict.Unknown('no decider was given'))
    const over = spent(batch)
    if (Option.isSome(over)) return Effect.succeed(Verdict.Unknown(over.value))
    batch.questions++
    step.asked[about]++
    const question: Question = {
      state,
      input: step.transition.inputSchema,
      supplied: step.transition.suppliedSchema,
      given: step.given,
      before,
      after,
    }
    return Effect.map(Effect.timed(decide(question)), ([took, verdict]) => {
      batch.millis += Duration.toMillis(took)
      return verdict
    })
  })

/** Whether the step admits anything: not where the facts show its guard false, or the decider finds nothing that passes it. */
export const admission = <R>(batch: Batch<R>, step: Step, state: Schema.Top) =>
  Effect.gen(function* () {
    if (step.admission !== undefined) return step.admission
    const guard = step.transition.when.node
    const refuted = Option.flatMap(step.untold, facts =>
      Option.fromUndefinedOr(facts.find(source => Verdict.isFalse(source.decide(guard)))),
    )
    let found: Admission = Option.match(refuted, {
      onNone: () => Admission.Possible(),
      onSome: source =>
        Admission.Never({
          evidence: Option.fromUndefinedOr(source.evidence),
          receipt: { assumptions: source.assumptions, applied: [], leftAlone: [] },
          stage: 'rules',
        }),
    })
    // A guard with no conjunct over integers tells the decider nothing; it is not asked about.
    if (Admission.$is('Possible')(found) && batch.decide !== undefined && !isTrue(step.given)) {
      const verdict = yield* ask(batch, step, 'admission', state, lit(true), lit(false))
      if (Verdict.isTrue(verdict))
        found = Admission.Never({
          evidence: verdict.evidence,
          receipt: step.schemas,
          stage: 'decider',
        })
    }
    step.admission = found
    return found
  })
