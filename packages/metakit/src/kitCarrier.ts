/**
 * Value-carried readers (`Kit.readerSlot`, `Kit.carry`, `Kit.readerOf`,
 * `Kit.findReader`, `Kit.hasReader`): attach a reader implementation to a
 * definition value under a typed symbol slot so pages that never construct
 * that value never bundle its reader.
 */
import { Option } from 'effect'
import { copied } from './copiedWith.js'
import { isTransition, noted } from './transitionMade.js'

export const CarrierTypeId: unique symbol = Symbol.for('metakit/kit/Carrier') // global: shared across copies so carried types align

/**
 * A typed symbol slot naming a reader capability `R` that a definition value
 * may carry without its generic consumer importing `R`'s implementation.
 */
export interface ReaderSlot<Id extends string, R> {
  readonly _tag: 'ReaderSlot'
  readonly id: Id
  readonly symbol: symbol
  readonly _reader?: () => R
}

/** A value `V` proved at the type level to carry reader `R` under slot `Id`. */
export type Carried<V, Id extends string, R> = V & {
  readonly [CarrierTypeId]: { readonly [K in Id]: R }
}

/** Extract the reader type `R` from a `ReaderSlot`. */
export type ReaderOf<S> = S extends ReaderSlot<string, infer R> ? R : never

const symbolOf = (id: string): symbol => Symbol.for(`metakit/carrier:${id}`)

/**
 * Declare a typed reader slot: `const EvalSlot = Kit.readerSlot<EvalFn>()('my-dsl/eval')`.
 * Uses `Symbol.for` so separate package copies agree on the slot.
 */
export const readerSlot =
  <R>() =>
  <const Id extends string>(id: Id): ReaderSlot<Id, R> => {
    if (id.trim().length === 0) {
      throw new Error('[metakit/kit] readerSlot: id must be a non-empty string')
    }
    return Object.freeze({ _tag: 'ReaderSlot' as const, id, symbol: symbolOf(id) })
  }

/**
 * What `slot` names, each read once: its id, and the symbol of that id. A slot
 * of another copy of the package has the same one; a slot whose own symbol is
 * another is refused, so none names a part of the value it is carried on.
 */
const taken = (
  slot: ReaderSlot<string, unknown>,
): { readonly id: string; readonly symbol: symbol } => {
  const id = `${slot.id}`
  const symbol = symbolOf(id)
  if (slot.symbol !== symbol) {
    throw new Error(
      `[metakit/kit] slot "${id}" holds another symbol than its id's: make it with Kit.readerSlot`,
    )
  }
  return { id, symbol }
}

/**
 * Return a frozen shallow copy of `value` carrying `reader` under `slot` as a
 * non-enumerable symbol property. Preserves `value`'s prototype, properties, and
 * any previously carried slots; throws if `slot` is already carried on `value`.
 */
export const carry = <V extends object, Id extends string, R>(
  value: V,
  slot: ReaderSlot<Id, R>,
  reader: R,
): Carried<V, Id, R> => {
  const { id, symbol } = taken(slot)
  if (typeof value !== 'object' || value === null) {
    throw new Error(`[metakit/kit] carry("${id}"): target must be a non-null object`)
  }
  if (Object.hasOwn(value, symbol)) {
    throw new Error(`[metakit/kit] carry: slot "${id}" is already carried on this value`)
  }
  const carried = Object.defineProperty({}, symbol, { value: reader })
  // A transition that carries a reader is still one.
  const copy = isTransition(value) ? noted(value, carried) : copied(value, carried)
  // cast: the slot was just written
  return copy as Carried<V, Id, R>
}

/** True when `value` carries a reader for `slot`. */
export const hasReader = <Id extends string, R>(
  value: unknown,
  slot: ReaderSlot<Id, R>,
): value is Carried<unknown, Id, R> =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, taken(slot).symbol)

/** Read the carried reader for `slot` from `value`, or `Option.none()` when absent. */
export const findReader = <Id extends string, R>(
  value: unknown,
  slot: ReaderSlot<Id, R>,
): Option.Option<R> => {
  const { symbol } = taken(slot)
  return typeof value === 'object' && value !== null && Object.hasOwn(value, symbol)
    ? Option.some(Reflect.get(value, symbol) as R)
    : Option.none()
}

/**
 * Extract the carried reader for `slot` from a value typed as carrying it.
 * Throws if `value` does not carry `slot` at runtime.
 */
export const readerOf = <Id extends string, R>(
  value: Carried<unknown, NoInfer<Id>, NoInfer<R>>,
  slot: ReaderSlot<Id, R>,
): R => {
  return Option.getOrThrowWith(
    findReader(value, slot),
    () => new Error(`[metakit/kit] readerOf: value does not carry reader slot "${slot.id}"`),
  )
}
