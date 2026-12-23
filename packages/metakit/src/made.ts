/**
 * What this copy of the package made, by kind. A mark on a value (a
 * `Symbol.for` key) is a claim: decoded data can carry one, since Effect's
 * JSON codec turns a key's text back into the symbol. Only a record no value
 * can reach is proof, so a reader that runs a value, or skips a check for it,
 * asks here. No entry of the package exports it.
 */
import { facts } from './platform.js'

/** The kinds of thing a record names; a part of one kind is no proof of another. */
export type MadeKind =
  | 'term'
  | 'path'
  | 'node'
  | 'binder'
  | 'op'
  | 'fold'
  | 'field'
  | 'relation'
  | 'implementation'
  | 'binding'
  | 'table'
  | 'policy'
  | 'reduction'

const kinds = /* @__PURE__ */ facts<object, MadeKind>() // state: the kind of each thing this copy made; each entry dies with its thing

/** Records that this copy made `value`, as a `kind`, and gives it back. The caller has frozen what it owns of it. */
export const made = <T extends object>(kind: MadeKind, value: T): T & Authentic<T> => {
  kinds.set(value, kind)
  // cast: the record just written is what the mark says; `isAuthentic` reads it back.
  return value as T & Authentic<T>
}

/** The kind this copy made `value` as; none where it did not make it. */
export const madeAs = (value: unknown): MadeKind | undefined =>
  typeof value === 'object' && value !== null ? kinds.get(value) : undefined

/** In the type alone. A private member, since a spread copy keeps every public one: `{ ...part }` is no `Authentic`. */
declare abstract class Mark {
  private readonly made: true
}

/** A `T` found to be one this copy made. Only `made`, `isAuthentic` and `authentic` give one, so what takes it cannot be handed a part nobody asked about. */
export type Authentic<T> = T & Mark

/** Whether this copy made `value` as a `kind`. The mark is in the type alone: the record is what is asked. */
export const isAuthentic = <T>(kind: MadeKind, value: T): value is T & Authentic<T> =>
  madeAs(value) === kind

/** `value`, once it is found to be one this copy made as a `kind`; throws `refused` where it is not. */
export const authentic = <T extends object>(
  kind: MadeKind,
  value: T,
  refused: string,
): Authentic<T> => {
  if (!isAuthentic(kind, value)) throw new Error(refused)
  return value
}
