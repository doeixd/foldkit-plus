/**
 * The variance record every Kept spec carries: what it reads (`In`) and what
 * it yields (`Out`), stated once under one key, and the accessors that read
 * them back. Only a constructor writes the key, so a spec written as a bare
 * object literal is no spec. Imports no reader.
 */
import type { Types } from 'effect'

/** The key of a Kept spec's variance record. */
export const KeptTypeId: unique symbol = Symbol.for('metakit/Kept') // global: a spec built by one copy of the package carries the key another copy's types name

/** What a Kept operator, fold or pipeline reads (`In`) and yields (`Out`). */
export interface KeptVariance<in In, out Out> {
  readonly _In: Types.Contravariant<In>
  readonly _Out: Types.Covariant<Out>
}

/** A join's record: it reads `Parent` rows, matches `Child` rows through its relation, and yields `Out`. */
export interface JoinVariance<in Parent, in out Child, out Out> extends KeptVariance<Parent, Out> {
  readonly _Child: Types.Invariant<Child>
}

/** A record at its top: every instance's record is assignable to it. */
export type RecordTop<V> = { readonly [K in keyof V]: (_: never) => unknown }

/**
 * What each Kept constructor writes at `KeptTypeId`. The record is read only
 * by the type checker, so the value is `undefined`.
 */
// cast: phantom record: the symbol property exists only in the type, never as a value.
export const keptRecord: never = undefined as never

/**
 * What a Kept spec reads: its row type. Over a union of specs it is what every
 * member reads, since the caller hands one value to whichever member it is.
 */
export type InOf<X> = [X] extends [
  { readonly [KeptTypeId]: { readonly _In: Types.Contravariant<infer In> } },
]
  ? In
  : never

/** What a Kept spec yields: a fold's result, an operator's output row, a pipeline's value. */
export type OutOf<X> = [X] extends [
  { readonly [KeptTypeId]: { readonly _Out: Types.Covariant<infer Out> } },
]
  ? Out
  : never

/** The child row a join matches through its relation. */
export type ChildOf<X> = [X] extends [
  { readonly [KeptTypeId]: { readonly _Child: Types.Invariant<infer Child> } },
]
  ? Child
  : never
