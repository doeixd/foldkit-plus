/** What a custom operation's implementation is, and the table a reader is given of them: types alone. */
import type { Option } from 'effect'
import type { CallFrame } from './foreignFrame.js'
import type { Authentic } from './made.js'
import type { ForeignOp, Refusal } from './nodeOps.js'

/** Marks, for the checker alone, what only this package makes; evaluation asks `made.ts`. */
export declare const MadeHere: unique symbol

/** One implementation of a custom operation, made by `Operation.implement`. */
export interface ForeignImplementation {
  readonly [MadeHere]: 'implementation'
  /**
   * The operation on argument values, after its null rule. It returns a
   * value, null, or a `Node.Refusal`; a throw is refused as `failed`. The
   * author's function is handed copies of what it could change.
   */
  readonly run: (args: ReadonlyArray<unknown>, foreign: ForeignImplementations) => unknown
  /**
   * How a call of `op` differs from the operation this implementation was
   * bound to, or none where it is that operation. A reader refuses a call it
   * names (`unsupported`), so an implementation bound to one operation never
   * answers for another of the same `id@version`.
   */
  readonly mismatch: (op: ForeignOp) => Option.Option<string>
  /** The refusal of every call of `op` where `mismatch` names a difference, noted in `foreign`; undefined where it names none. */
  readonly misbound: (op: ForeignOp, foreign: ForeignImplementations) => Refusal | undefined
  /** A call of `op` this implementation is bound to: `run`, behind every check of the arguments and the answer. */
  readonly call: (
    op: Authentic<ForeignOp>,
    args: ReadonlyArray<unknown>,
    foreign: Authentic<ForeignImplementations>,
    frame?: CallFrame,
    /** The answer is only passed on: an object is given as a reading of what `run` gave. */
    asHeld?: boolean,
  ) => unknown
  /** What `op` combined over nothing gives: the identity it claims, as its result Schema holds a value, or the refusal of one it does not admit. */
  readonly none: (op: ForeignOp) => unknown
}

/**
 * The implementations a reader is given, by `id@version` (`Node.foreignName`),
 * so two versions of one operation each have theirs: a table made by
 * `Operation.implementations`, `Operation.override` or `Operation.restrict`.
 * It does not change; a reader refuses any other record by name.
 */
export interface ForeignImplementations {
  readonly [MadeHere]: 'table'
  readonly [name: string]: ForeignImplementation
}
