/**
 * The algebraic claims of a custom operation, typed by its signature
 * (`Operation.Claims`), and as a descriptor stores them (`Operation.StoredClaims`).
 */
import type { Schema } from 'effect'
import type * as Node from './node.js'
import type { AnyOperation, Operation } from './operationDefine.js'

/**
 * `Yes` where `Args` is two arguments and they and `R` hold one type, else `No`.
 * One conditional, checking the three types round a cycle, so it resolves
 * while a Schema is still a type parameter (a nested one does not, and a
 * claim of a generic operation could not be stated).
 */
type WhenBinary<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  Yes,
  No,
> = Args extends readonly [infer A extends Schema.Top, infer B extends Schema.Top]
  ? [A['Type'], B['Type'], R['Type']] extends [B['Type'], R['Type'], A['Type']]
    ? Yes
    : No
  : No

/** `Yes` where `Args` is one argument holding `R`'s type, else `No`; one conditional, as `WhenBinary`. */
type WhenUnary<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  Yes,
  No,
> = Args extends readonly [infer A extends Schema.Top]
  ? [A['Type'], R['Type']] extends [R['Type'], A['Type']]
    ? Yes
    : No
  : No

type MonotoneTuple<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: Node.MonotoneDirection
}

/**
 * Algebraic claims typed by the operation's signature. A claim that does not
 * fit the signature resolves to a human-readable sentence rather than `never`.
 * Each claim is one flat conditional, so the claims of a generic operation
 * (`over`) are checked while its Schemas are type parameters.
 */
export type Claims<Args extends ReadonlyArray<Schema.Top>, R extends Schema.Top> = {
  readonly identity?: WhenBinary<
    Args,
    R,
    { readonly value: Schema.Schema.Type<R>; readonly side: Node.ClaimSide },
    'identity needs two arguments of one Schema and a result of that Schema'
  >
  readonly absorbing?: WhenBinary<
    Args,
    R,
    {
      readonly value: Schema.Schema.Type<R>
      readonly result: Schema.Schema.Type<R>
      readonly side: Node.ClaimSide
    },
    'absorbing needs two arguments of one Schema and a result of that Schema'
  >
  readonly idempotent?: WhenBinary<
    Args,
    R,
    true,
    WhenUnary<
      Args,
      R,
      true,
      'idempotent needs one or two arguments of one Schema and a result of that Schema'
    >
  >
  readonly commutative?: WhenBinary<
    Args,
    R,
    true,
    'commutative needs two arguments of one Schema and a result of that Schema'
  >
  readonly associative?: WhenBinary<
    Args,
    R,
    true | { readonly unlessRefused: true },
    'associative needs two arguments of one Schema and a result of that Schema'
  >
  readonly invertible?: Args extends readonly [
    infer A extends Schema.Top,
    infer B extends Schema.Top,
  ]
    ? {
        readonly inverse:
          | WhenBinary<Args, R, 'self', never>
          | Operation<string, number, readonly [R, B], A, 'strict' | 'own', object>
      }
    : 'invertible needs two arguments (A, B) => R'
  readonly monotone?: MonotoneTuple<Args>
  /** Never throws or returns a `Refusal` when given non-refused arguments matching its Schemas. */
  readonly total?: true
}

/**
 * The claims as a descriptor stores them: as stated, but an `invertible`
 * claim's inverse operation held as its descriptor, which is what an
 * expression tree and every reader of claims carry.
 */
export type StoredClaims<C> = {
  readonly [K in keyof C]: K extends 'invertible'
    ? C[K] extends { readonly inverse: infer I }
      ? { readonly inverse: I extends AnyOperation ? I['descriptor'] : I }
      : C[K]
    : C[K]
}
