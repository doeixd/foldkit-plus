/**
 * Value-carried readers (`Kit.readerSlot`, `Kit.carry`, `Kit.readerOf`,
 * `Kit.findReader`, `Kit.hasReader`): attach a reader implementation to a
 * definition value under a typed symbol slot so pages that never construct
 * that value never bundle its reader.
 */
import { Option } from 'effect'
import { copiedAs } from './carriedCopy.js'
import { isAuthentic, made } from './made.js'

export const CarrierTypeId: unique symbol = Symbol('metakit/kit/Carrier')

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

/** What `carry` puts under a slot's symbol, recorded as its own: the reader, and the slot it is for. */
interface Cell {
  readonly symbol: symbol
  readonly reader: unknown
}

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
 * A term, a path, a transition, a machine and a source of `For` are still that.
 * What is known by who it is (a reference, an operator, a relation) throws.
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
  const cell: Cell = made('carried', { symbol, reader })
  const copy = copiedAs(`carry("${id}")`, value, Object.defineProperty({}, symbol, { value: cell }))
  // cast: the slot was just written
  return copy as Carried<V, Id, R>
}

/** What `value` holds under `slot`, where `carry` put it there: a mark under the slot's symbol is a claim any code or data can make. */
const cellOf = (value: unknown, slot: ReaderSlot<string, unknown>): Cell | undefined => {
  const { symbol } = taken(slot)
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, symbol)) return undefined
  // cast: what a slot holds is a cell, which the record then says
  const cell = Reflect.get(value, symbol) as Cell
  return isAuthentic('carried', cell) && cell.symbol === symbol ? cell : undefined
}

/** True when `value` carries a reader for `slot`. */
export const hasReader = <Id extends string, R>(
  value: unknown,
  slot: ReaderSlot<Id, R>,
): value is Carried<unknown, Id, R> => cellOf(value, slot) !== undefined

/** Read the carried reader for `slot` from `value`, or `Option.none()` when absent. */
export const findReader = <Id extends string, R>(
  value: unknown,
  slot: ReaderSlot<Id, R>,
): Option.Option<R> => {
  const cell = cellOf(value, slot)
  // cast: the slot's type names the reader `carry` was given for it
  return cell === undefined ? Option.none() : Option.some(cell.reader as R)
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
