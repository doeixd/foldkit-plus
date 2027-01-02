/**
 * Value-side dual/pipeable combinators over `Operation` and `Language`
 * (re-exported by `@doeixd/metakit/kit` and `@doeixd/metakit/syntax`).
 */
import type { Schema } from 'effect'
import type { Language } from './language.js'
import type { ArgValue, CallResult } from './operationCall.js'
import type { Operation } from './operationDefine.js'
import type { Top as OperationTop } from './operationTop.js'
import type { ExprInput, NullIn } from './ops/core.js'

/** Dual callable for a binary `Operation` with `self` at index 0: `op(a, b)` or `pipe(a, op(b))`. */
export interface DualBinary0<
  A extends Schema.Top,
  B extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
> {
  <E0, E1, V0 extends ArgValue<A>, V1 extends ArgValue<B>>(
    self: ExprInput<E0, V0>,
    other: ExprInput<E1, V1>,
  ): CallResult<E0 & E1, R, N, NullIn<V0> | NullIn<V1>>
  <E1, V1 extends ArgValue<B>>(
    other: ExprInput<E1, V1>,
  ): <E0, V0 extends ArgValue<A>>(
    self: ExprInput<E0, V0>,
  ) => CallResult<E0 & E1, R, N, NullIn<V0> | NullIn<V1>>
}

/** Dual callable for a binary `Operation` with `self` at index 1: `op(a, b)` or `pipe(b, op(a))`. */
export interface DualBinary1<
  A extends Schema.Top,
  B extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
> {
  <E0, E1, V0 extends ArgValue<A>, V1 extends ArgValue<B>>(
    first: ExprInput<E0, V0>,
    self: ExprInput<E1, V1>,
  ): CallResult<E0 & E1, R, N, NullIn<V0> | NullIn<V1>>
  <E0, V0 extends ArgValue<A>>(
    first: ExprInput<E0, V0>,
  ): <E1, V1 extends ArgValue<B>>(
    self: ExprInput<E1, V1>,
  ) => CallResult<E0 & E1, R, N, NullIn<V0> | NullIn<V1>>
}

/** Dual callable for a ternary `Operation` with `self` at index 0: `op(a, b, c)` or `pipe(a, op(b, c))`. */
export interface DualTernary0<
  A extends Schema.Top,
  B extends Schema.Top,
  C extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
> {
  <E0, E1, E2, V0 extends ArgValue<A>, V1 extends ArgValue<B>, V2 extends ArgValue<C>>(
    self: ExprInput<E0, V0>,
    second: ExprInput<E1, V1>,
    third: ExprInput<E2, V2>,
  ): CallResult<E0 & E1 & E2, R, N, NullIn<V0> | NullIn<V1> | NullIn<V2>>
  <E1, E2, V1 extends ArgValue<B>, V2 extends ArgValue<C>>(
    second: ExprInput<E1, V1>,
    third: ExprInput<E2, V2>,
  ): <E0, V0 extends ArgValue<A>>(
    self: ExprInput<E0, V0>,
  ) => CallResult<E0 & E1 & E2, R, N, NullIn<V0> | NullIn<V1> | NullIn<V2>>
}

/**
 * Derive a data-first / data-last callable from an `Operation` with an explicit
 * receiver position (`self: 0` or `self: 1`). Never silently swaps operands
 * of non-commutative operations.
 */
export function dual<
  Id extends string,
  V extends number,
  A extends Schema.Top,
  B extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation<Id, V, readonly [A, B], R, N, C>,
  options?: { readonly self?: 0 },
): DualBinary0<A, B, R, N>
export function dual<
  Id extends string,
  V extends number,
  A extends Schema.Top,
  B extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation<Id, V, readonly [A, B], R, N, C>,
  options: { readonly self: 1 },
): DualBinary1<A, B, R, N>
export function dual<
  Id extends string,
  V extends number,
  A extends Schema.Top,
  B extends Schema.Top,
  CArg extends Schema.Top,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation<Id, V, readonly [A, B, CArg], R, N, C>,
  options?: { readonly self?: 0 },
): DualTernary0<A, B, CArg, R, N>
export function dual(
  operation: OperationTop & ((...args: never) => unknown),
  options?: { readonly self?: number },
): (...args: ReadonlyArray<unknown>) => unknown {
  // cast: an operation's call is typed per arity; the arity checks below are what this call relies on.
  const op = operation as unknown as OperationTop & ((...args: ReadonlyArray<unknown>) => unknown)
  const arity = op.descriptor.args.length
  const selfPos = options?.self ?? 0
  if (!Number.isInteger(selfPos) || selfPos < 0 || selfPos >= arity) {
    throw new RangeError(
      `[metakit/syntax] dual("${op.descriptor.id}"): self position ${selfPos} out of range for arity ${arity}`,
    )
  }
  return (...args: ReadonlyArray<unknown>): unknown => {
    if (args.length === arity) return op(...args)
    if (args.length === arity - 1) {
      return (self: unknown) => {
        const full = [...args.slice(0, selfPos), self, ...args.slice(selfPos)]
        return op(...full)
      }
    }
    throw new RangeError(
      `[metakit/syntax] dual("${op.descriptor.id}"): expected ${arity} (data-first) or ${arity - 1} (data-last) argument(s), got ${args.length}`,
    )
  }
}

const RESERVED_PROPS = new Set([
  'then',
  'pipe',
  'constructor',
  'toString',
  'toJSON',
  'valueOf',
  '__proto__',
])

type DualOfOp<O> =
  O extends Operation<
    string,
    number,
    readonly [infer A extends Schema.Top, infer B extends Schema.Top],
    infer R extends Schema.Top,
    infer N extends 'strict' | 'own',
    object
  >
    ? DualBinary0<A, B, R, N>
    : O extends Operation<
          string,
          number,
          readonly [
            infer A extends Schema.Top,
            infer B extends Schema.Top,
            infer C extends Schema.Top,
          ],
          infer R extends Schema.Top,
          infer N extends 'strict' | 'own',
          object
        >
      ? DualTernary0<A, B, C, R, N>
      : O

type FamilyMap = Readonly<Record<string, Readonly<Record<string, OperationTop>>>>

export type DualFamilies<F extends FamilyMap> = {
  readonly [Family in keyof F]: {
    readonly [Op in keyof F[Family]]: DualOfOp<F[Family][Op]>
  }
}

/**
 * Derive a dual/pipeable namespace (`self: 0`) for every operation in `language`.
 * Rejects reserved JS property names (`then`, `pipe`, `constructor`, …) loudly.
 */
export const dualLanguage = <F extends FamilyMap>(language: Language<F>): DualFamilies<F> => {
  const out: Record<string, Record<string, unknown>> = {}
  for (const familyName of Object.keys(language.families)) {
    if (RESERVED_PROPS.has(familyName)) {
      throw new Error(`[metakit/syntax] dualLanguage: reserved family name "${familyName}"`)
    }
    const family = language.families[familyName]!
    const dualFamily: Record<string, unknown> = {}
    for (const opName of Object.keys(family)) {
      if (RESERVED_PROPS.has(opName)) {
        throw new Error(
          `[metakit/syntax] dualLanguage: reserved operation name "${familyName}.${opName}"`,
        )
      }
      const op = family[opName]! as OperationTop & ((...args: ReadonlyArray<unknown>) => unknown)
      const arity = op.descriptor.args.length
      // cast: dual's overloads are keyed by a literal arity; a runtime arity cannot select one.
      dualFamily[opName] = arity === 2 || arity === 3 ? dual(op as never) : op
    }
    out[familyName] = dualFamily
  }
  return out as DualFamilies<F>
}
