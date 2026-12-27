/** The types of a keyed list as a term reads it: an array that knows its key and the list it was read from. */
import type { Keyed } from './keyedList.js'

/** Phantom symbol carrying the declared key field name on a keyed list's type. */
export declare const KeyedBy: unique symbol

/**
 * What a reader of an expression sees of a list declared with `Arr.keyed`:
 * its rows in order, with the declared key field `K` in the type. A path to
 * the list is typed so; the state holds a `Keyed<E, K>`.
 *
 * The brand property is optional so a plain array remains assignable where an
 * expression of the list is expected.
 */
export type KeyedArray<
  E,
  K extends string = string,
  Q = unknown,
  Held = unknown,
> = ReadonlyArray<E> & {
  readonly [KeyedBy]?: unknown extends Q ? K : Q
  readonly [HeldAs]?: Held
}

/** Phantom symbol carrying the held list a `KeyedArray` was read from. */
export declare const HeldAs: unique symbol

/** The held list a write takes at a place read as `A`, beside the list of its rows; never where `A` is no keyed list. */
export type HeldIn<A> = A extends unknown
  ? typeof HeldAs extends keyof A
    ? Extract<A[typeof HeldAs], Keyed<unknown, string, unknown>>
    : never
  : never
