/**
 * An operation's variance record, `Operation.Top` and the funnel back from it
 * (`@doeixd/metakit/operation`): the key every declared operation carries, what
 * it records, any operation, its id, and `parts`. Imports no reader.
 */
import type { Schema, Types } from 'effect'
import type * as Node from './node.js'
import type { Operation } from './operationDefine.js'

/** The key of an operation's variance record. */
export const OperationTypeId: unique symbol = Symbol.for('metakit/Operation') // global: an operation declared by one copy of the package carries the key another copy's types name

/**
 * What an operation is declared with. `Operation` is a call signature
 * intersected with its descriptor, which takes no variance annotation, so the
 * record carries the polarity. Every entry is one the operation holds and a
 * reader receives, the argument Schemas included (an implementation or a
 * lowering reads their arity and types; a call's own arguments are checked by
 * the call signature). `_Args` at `in` would also stop TypeScript reading a
 * generic operation's instantiation at its constraint.
 */
export interface OperationVariance<Id, V, Args, R, N, C> {
  readonly _Id: Types.Covariant<Id>
  readonly _V: Types.Covariant<V>
  readonly _Args: Types.Covariant<Args>
  readonly _R: Types.Covariant<R>
  readonly _N: Types.Covariant<N>
  readonly _C: Types.Covariant<C>
}

/**
 * What `declare` writes at `OperationTypeId`. The record is read only by the
 * type checker, so the value is `undefined`.
 */
// cast: phantom record: the symbol property exists only in the type, never as a value.
export const operationRecord: never = undefined as never

/**
 * Any declared `Operation`, regardless of id, version, arity, null rule or
 * claims. A function of your own over any operation takes
 * `O extends Operation.Top`, reads its parts with `IdOf`, `ArgsOf` and
 * `ResultOf`, and reaches a typed reader through `Operation.parts`.
 */
export interface Top {
  readonly [OperationTypeId]: {
    readonly [K in keyof OperationVariance<never, never, never, never, never, never>]: (
      _: never,
    ) => unknown
  }
  readonly descriptor: Node.ForeignOp & {
    readonly args: ReadonlyArray<Schema.Top>
    readonly result: Schema.Top
  }
}

/** The record of `O`, read without distributing over a union. */
type RecordOf<O> = [O] extends [{ readonly [OperationTypeId]: infer V }] ? V : never

/** An operation's id. Over a union, any member's. */
export type IdOf<O extends Top> =
  RecordOf<O> extends { readonly _Id: Types.Covariant<infer Id> } ? Id : never

/**
 * An operation typed as the `Operation` its record states. Exact for what
 * `define` and `derived` make, so `parts` loses nothing.
 */
export type Parts<O extends Top> =
  RecordOf<O> extends {
    readonly _Id: Types.Covariant<infer Id extends string>
    readonly _V: Types.Covariant<infer V extends number>
    readonly _Args: Types.Covariant<infer Args extends ReadonlyArray<Schema.Top>>
    readonly _R: Types.Covariant<infer R extends Schema.Top>
    readonly _N: Types.Covariant<infer N extends 'strict' | 'own'>
    readonly _C: Types.Covariant<infer C extends object>
  }
    ? Operation<Id, V, Args, R, N, C>
    : never

/**
 * The operation, typed as the `Operation` its record states: a function that
 * takes `O extends Operation.Top` reaches a reader typed by `Operation<…>`
 * through it. An identity.
 */
export const parts = <O extends Top>(op: O): Parts<O> =>
  // cast: only `declare` writes the record, from the Schemas and claims the operation holds.
  op as unknown as Parts<O>
