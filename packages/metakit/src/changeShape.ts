/**
 * What a change plan is: an action a runtime takes when a step commits, the
 * evidence that the action is sound, and the one question a decider
 * answers. `@doeixd/metakit/change` re-exports these; the modules that decide
 * a plan build them.
 */
import { Data, type Effect, type Option, type Schema } from 'effect'
import type { LinearForm } from './changeLinear.js'
import type { Reads, Writes } from './footprint.js'
import type { Authentic } from './made.js'
import type * as Node from './node.js'
import type { Receipt } from './ops/factSource.js'
import type { Expr } from './path.js'
import type { Direction } from './properties.js'
import type * as Verdict from './verdict.js'

/** One part of a value the step reaches, and why the step leaves its outcome as it was. */
export interface Part {
  /** The part, over the state as the value reads it. */
  readonly term: Node.Node
  readonly by: Unchanged
}

/** Why a value is the same after the step as before: the evidence of a `Keep`. */
export type Unchanged = Data.TaggedEnum<{
  /** The step writes nothing the value reads. */
  Footprints: { readonly writes: Writes<'state'>; readonly reads: Reads<'state'> }
  /** Its linear form over exact integers is one before and after: a reader recomputes both. */
  Linear: { readonly before: LinearForm; readonly after: LinearForm }
  /** The step only reorders `lists`, and the value reads how many rows they hold. */
  Permutation: { readonly lists: ReadonlyArray<ReadonlyArray<string>> }
  /**
   * A sum over the keyed list `list` whose step patches only the rows `keys`
   * name, each shown held and the keys shown apart: the rows' parts of the
   * sum have one linear form before and after (`before`, `after`, over a
   * symbolic row `#i` for the row of `keys[i]`), so the total is the same.
   */
  Rows: {
    readonly list: ReadonlyArray<string>
    readonly keys: ReadonlyArray<Node.Node>
    readonly before: LinearForm
    readonly after: LinearForm
  }
  /**
   * Every part the step reaches keeps its outcome (`parts`), and nothing else
   * the value reads is written: a part shown kept once is kept for every value
   * that holds it.
   */
  Parts: { readonly parts: ReadonlyArray<Part> }
  /** A decider showed that no admitted step changes it. */
  Decided: { readonly evidence: Option.Option<Verdict.ProofEvidence> }
  /** The step admits nothing; why is the transition's `Admission`, not repeated here. */
  NeverAdmitted: {}
}>

export const Unchanged = /* @__PURE__ */ Data.taggedEnum<Unchanged>()

/** How a threshold stays put: the step moves `read` one way, and the comparison is monotone in it. */
export interface Monotone {
  /** The state path the comparison reads and the step writes. */
  readonly read: ReadonlyArray<string>
  /** Which way every admitted step moves it, from `num.add`'s or `num.sub`'s monotone row and the sign of the amount. */
  readonly moves: Direction
  /** The comparison, whose monotone row in that side decides which answer stays. */
  readonly comparison: Node.CoreOpId
}

/** Why a `KeepWhile` condition keeps the derived value when it evaluates to `true`. */
export type KeepCondition = Data.TaggedEnum<{
  /** A monotone comparison of a written path whose step moves it one way. */
  Monotone: Monotone & { readonly stable: boolean }
  /** Every dynamic write key to `list` falls outside the derived value's read region(s). */
  Region: {
    readonly list: ReadonlyArray<string>
    readonly writeKeys: ReadonlyArray<Node.Node>
  }
}>

export const KeepCondition = /* @__PURE__ */ Data.taggedEnum<KeepCondition>()

/** How a value is updated from the step instead of evaluated: the action and its evidence at once. */
export type Change = Data.TaggedEnum<{
  /**
   * Kept from the row changes of the keyed list at `list`, by the fold
   * `Kept.fromExpr` keeps of the value. Only where every write the value
   * reads changes the list row by row (a patch, an insertion, a removal, a
   * move), never where the list is replaced whole and every row must be diffed.
   */
  Rows: { readonly list: ReadonlyArray<string> }
  /**
   * The value after the step is the value held plus `by`, an integer term over
   * the step's environment `{ state, input, supplied }` read before it commits:
   * the change of each written path carried through the value's operators.
   */
  Term: { readonly by: Node.Node }
}>

export const Change = /* @__PURE__ */ Data.taggedEnum<Change>()

/** Why a value must be evaluated again. */
export type Reason = Data.TaggedEnum<{
  /** The step writes what it reads, and no rule shows it unchanged. */
  Reaches: { readonly detail: string }
  /** A decider found an admitted step that changes it. */
  Witness: { readonly env: unknown }
  /** A decider could not answer (its own unknown, a timeout, an operation it does not read, a spent budget). */
  Undecided: { readonly detail: string }
}>

export const Reason = /* @__PURE__ */ Data.taggedEnum<Reason>()

/**
 * What a runtime does to a derived value whose type is `A` when a step
 * commits, with the evidence that it is sound. The tag is the action, and the
 * only thing a runtime reads (`Change.next` applies it); the rest says why.
 * `receipt` names the Schemas and facts the evidence assumed, in the shape a
 * fact source's receipt has: a plan holds only for a state they accept.
 */
type PlanOf<A> =
  | {
      /** The value is the same after the step: keep it. */
      readonly _tag: 'Keep'
      readonly evidence: Unchanged
      readonly receipt: Receipt
    }
  | {
      /**
       * Keep the value while `when` evaluates to plain `true` over
       * `{ ...before, held }` (`{ state, input, supplied, held }`);
       * otherwise follow `otherwise`.
       */
      readonly _tag: 'KeepWhile'
      readonly when: Node.Node
      readonly otherwise: PlanOf<A>
      readonly evidence: KeepCondition
      readonly receipt: Receipt
    }
  | {
      /** Update the value from the step's change (`Rows` or `Term`), not by evaluating it. */
      readonly _tag: 'Update'
      readonly change: Change
      readonly receipt: Receipt
    }
  | {
      /** Evaluate the value again, for `reason`. */
      readonly _tag: 'Evaluate'
      readonly reason: Reason
    }

interface PlanDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: PlanOf<this['A']>
}

/** The constructors, guards and `$match` of a plan. */
export const Plan = /* @__PURE__ */ Data.taggedEnum<PlanDefinition>()

/** A plan for a derived value whose type is `A`. */
export type Plan<A> = PlanOf<A>

/**
 * The one question a decider answers: is there a state, an input and a
 * supplied value, admitted by `given`, where `before` and `after` have
 * different outcomes (a value, a null, or a refusal with its reason)? Both
 * read `{ state, input, supplied }`; `after` is `before` with each written
 * path put in place of the value the step writes there. `True` is none,
 * `False` names one, `Unknown` is neither. Whether the guard admits any step
 * is this question with `before` true and `after` false.
 */
export interface Question {
  readonly state: Schema.Top
  readonly input: Option.Option<Schema.Top>
  readonly supplied: Option.Option<Schema.Top>
  readonly given: Node.Node
  readonly before: Node.Node
  readonly after: Node.Node
}

/** Answers a `Question`; every call must end within its own bound (`Prove.changeDecider`'s timeout). */
export type Decider<R = never> = (question: Question) => Effect.Effect<Verdict.Verdict, never, R>

/**
 * Which of the planner's steps answered a pair, cheapest first: the
 * footprints, the rules (the property tables, the facts and the rules over
 * rows and operators), the decider; `none` for a pair left to evaluate.
 */
export type Stage = 'footprints' | 'rules' | 'decider' | 'none'

/** Whether a transition admits any step, and if not, why. */
export type Admission = Data.TaggedEnum<{
  /** No step was shown impossible (or none of its pairs needed asking): its pairs are planned. */
  Possible: {}
  /**
   * No state, input and supplied value the facts or the decider allow pass
   * the step's guard, so every claim about it holds and each of its plans is
   * `Keep` with evidence `NeverAdmitted`.
   */
  Never: {
    readonly evidence: Option.Option<Verdict.ProofEvidence>
    readonly receipt: Receipt
    readonly stage: Stage
  }
}>

export const Admission = /* @__PURE__ */ Data.taggedEnum<Admission>()

/** The plan for one derived value under one transition, and the step that answered it. */
export interface Planned<A> {
  /** The term this answer concerns, including the read forms of its paths. */
  readonly term: Node.Node
  readonly plan: Plan<A>
  readonly stage: Stage
}

/** What a derived value's expression evaluates to. */
type ValueOf<V> = V extends Expr<never, infer A> ? A : unknown

/** A plan for each value, in the shape the values were given in (a record or a tuple). */
export type PlannedOf<Values> = { readonly [K in keyof Values]: Planned<ValueOf<Values[K]>> }

/** Questions put to the decider: whether a step admits anything, and about the values. */
export interface Questions {
  readonly admission: number
  readonly values: number
}

/** One transition's row: whether it admits anything, a plan per value, and the questions it cost. */
export interface Row<T, Values> {
  readonly transition: T
  readonly admission: Admission
  readonly plans: PlannedOf<Values>
  readonly questions: Questions
}

/** A pair the decider could not answer or was not asked about: its plan is `Evaluate(Undecided)`. */
export interface Undecided<T> {
  readonly transition: T
  /** The value's key among the values given (a record's key or a tuple's index). */
  readonly key: PropertyKey
  readonly reason: string
}

/** What planning a set of pairs cost, and what it left undecided. */
export interface Report<T> {
  /** How many pairs each step answered; a never-admitted transition's pairs count as `rules` or `decider`, by who showed it. */
  readonly pairs: Readonly<Record<Stage, number>>
  /** Every question put to the decider, across the rows: what the budget counts. */
  readonly questions: Questions
  /** Milliseconds spent waiting on the decider. */
  readonly millis: number
  /** The pairs left to evaluate because the decider could not answer or was not asked. */
  readonly undecided: ReadonlyArray<Undecided<T>>
}

/** The rows of a set of transitions planned against a set of values, and the report of it. */
export interface Plans<T, Values> extends Authentic<object> {
  readonly rows: ReadonlyArray<Row<T, Values>>
  readonly report: Report<T>
}
