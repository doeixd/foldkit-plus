/** The rows of the checker's table of operators: how each primitive is decided. */
import type * as Node from '../node.js'
import type * as Interval from './interval.js'
import type * as Verdict from '../verdict.js'
import type { AbstractState } from './state.js'

/**
 * A numeric operator's row: how its result is bounded, and whether its
 * evaluator may refuse the result.
 */
export interface TermOp {
  readonly _tag: 'Term'
  /** What every result lies in, whatever the operands. */
  readonly range: Interval.Interval
  /** The result's interval from the operands'. */
  readonly forward: (args: ReadonlyArray<Interval.Interval>) => Interval.Interval
  /** Whether the result is an integer, given which operands are. */
  readonly integral: (args: ReadonlyArray<boolean>) => boolean
  /** Whether the evaluator refuses an operand or a result outside the safe range. */
  readonly refuses: boolean
  /**
   * Where the evaluator refuses by something besides the result's range: whether
   * the operands, from their intervals and whether each is an integer, keep it
   * from refusing. Absent: the result's interval lies within the safe range.
   */
  readonly unrefused?: (
    args: ReadonlyArray<Interval.Interval>,
    integers: ReadonlyArray<boolean>,
  ) => boolean
  /** The difference constraints an integer result has with its operands. */
  readonly relation: 'add' | 'sub' | 'none'
  /** Whether the evaluator refuses an operand that is text holding a NUL. */
  readonly unportable: boolean
  /** Whether the operands are proven to have the runtime kinds the operator expects (no `ill-typed` refusal). */
  readonly operandsFit?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
  /** Whether the call has a value, where its operands having theirs and `inRange` do not rule out null (`num.div`/`num.rem` with `onZero: 'null'`). */
  readonly valued?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
}

/** A boolean operator's row: how it is decided, and what its truth and its falsity say. */
export interface PredicateOp {
  readonly _tag: 'Predicate'
  /** Null only where an operand is refused: `eq.*` and `null.isNull`. */
  readonly neverNull: boolean
  /** The numeric terms the row reasons with besides its operands (`str.len(x)` for a search in `x`). */
  readonly measures: (args: ReadonlyArray<Node.Node>) => ReadonlyArray<Node.Node>
  /** The verdict on the call's value. */
  readonly decide: (args: ReadonlyArray<Node.Node>, state: AbstractState) => Verdict.Verdict<never>
  /** Record that the call evaluates to true. */
  readonly assume: (args: ReadonlyArray<Node.Node>, state: AbstractState) => void
  /** Record that the call evaluates to false. */
  readonly refute: (args: ReadonlyArray<Node.Node>, state: AbstractState) => void
  /** Whether the evaluator refuses an operand that is text holding a NUL. */
  readonly unportable: boolean
  /** Whether the operands are proven to have the runtime kinds the operator expects (no `ill-typed` refusal). */
  readonly operandsFit?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
  /** Whether the call has a value, where its operands having theirs does not say (`eq.among`). */
  readonly valued?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
}

/** A row for a call whose value is text or an operand: no interval, no truth value. */
export interface ValueOp {
  readonly _tag: 'Value'
  /** Whether the evaluator refuses an operand that is text holding a NUL. */
  readonly unportable: boolean
  /** Whether the operands are proven to have the runtime kinds the operator expects (no `ill-typed` refusal). */
  readonly operandsFit?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
  /** Whether the call has a value, for one that is not strict (`null.coalesce`). */
  readonly valued?: (args: ReadonlyArray<Node.Node>, state: AbstractState) => boolean
}

export type AbstractOp = TermOp | PredicateOp | ValueOp
