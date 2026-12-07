/**
 * What a change plan is: its answers, their evidence and the one question a
 * decider answers. `@doeixd/metakit/change` re-exports these; the modules
 * that decide a plan build them.
 */
import { Data, type Effect, type Option, type Schema } from 'effect'
import type { LinearForm } from './changeLinear.js'
import type { Reads, Writes } from './footprint.js'
import type * as Node from './node.js'
import type { Receipt } from './ops/factSource.js'
import type { Direction } from './properties.js'
import type * as Verdict from './verdict.js'

/** One part of a value the step reaches, and why the step leaves its outcome as it was. */
export interface Part {
  /** The part, over the state as the value reads it. */
  readonly term: Node.Node
  readonly by: Preservation
}

/** Why a value is the same after the step as before. */
export type Preservation = Data.TaggedEnum<{
  /** Its linear form over exact integers is one before and after: a reader recomputes both. */
  Linear: { readonly before: LinearForm; readonly after: LinearForm }
  /** The step only reorders `lists`, and the value reads which rows they hold, not their order. */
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
  /** A decider could not answer (its own unknown, a timeout, an operation it does not read, a spent budget). */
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
  Delta: { readonly source: ReadonlyArray<string>; readonly receipt: Receipt }
  /**
   * The value after the step is the value held plus `by`, an integer term over
   * the step's environment `{ state, input, supplied }` read before it commits:
   * the change of each written path carried through the value's operators
   * (`Change.shift` applies it).
   */
  Shift: { readonly by: Node.Node; readonly receipt: Receipt }
  /**
   * No state and input the facts or the decider allow pass the step's guard,
   * so a claim about the step would hold of no step, and none is made.
   */
  NeverAdmitted: {
    readonly evidence: Option.Option<Verdict.ProofEvidence>
    readonly receipt: Receipt
  }
  Recompute: { readonly reason: Reason }
}>

export const Plan = /* @__PURE__ */ Data.taggedEnum<Plan>()

/**
 * The one question a decider answers: is there a state and an input, admitted
 * by `given`, where `before` and `after` have different outcomes (a value, a
 * null, or a refusal with its reason)? Both read `{ state, input, supplied }`;
 * `after` is `before` with each written path put in place of the value the
 * step writes there. `True` is none, `False` names one, `Unknown` is neither.
 * Whether the guard admits any step is this question with `before` true and
 * `after` false.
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

/**
 * Which of the planner's steps answered a pair, cheapest first: the
 * footprints, the rules (the property tables, the facts and the rules over
 * rows and operators), the decider; `none` for a pair left to recompute.
 */
export type Stage = 'footprints' | 'rules' | 'decider' | 'none'

/** The plan for one transition and one derived value, and the step that answered it. */
export interface Planned<T, V> {
  readonly transition: T
  readonly value: V
  readonly plan: Plan
  readonly stage: Stage
}

/** What planning a set of pairs cost, and what it left undecided. */
export interface Report<T, V> {
  /** How many pairs each step answered. */
  readonly pairs: Readonly<Record<Stage, number>>
  /** Questions put to the decider, whether each step admits anything among them. */
  readonly questions: number
  /** Milliseconds spent waiting on the decider. */
  readonly millis: number
  /** The pairs the decider could not answer or was not asked for, its budget spent: each is `Recompute(Undecided)`. */
  readonly undecided: ReadonlyArray<Planned<T, V>>
}

/** The plan for every pair of a set of transitions and derived values, and the report of it. */
export interface Plans<T, V> {
  readonly plans: ReadonlyArray<Planned<T, V>>
  readonly report: Report<T, V>
}
