/**
 * What this copy of the package made, by kind. A mark on a value (a
 * `Symbol.for` key) is a claim: decoded data can carry one, since Effect's
 * JSON codec turns a key's text back into the symbol. Only a record no value
 * can reach is proof, so a reader that runs a value, or skips a check for it,
 * asks here. No entry of the package exports it.
 *
 * The record is a private field of the thing itself: only code inside
 * `Stamp` can write or read it, no reflection shows it, and a copy, an heir
 * and a proxy have none. A thing carries it from the moment it is made, so
 * making one costs no entry in a table.
 */
import { freeze, isArray } from './platform.js'

/** The kinds of thing a record names; a part of one kind is no proof of another. */
export type MadeKind =
  | 'term'
  | 'path'
  | 'path-member'
  | 'node'
  | 'opaque-result'
  | 'binder'
  | 'op'
  | 'fold'
  | 'relation'
  | 'implementation'
  | 'binding'
  | 'table'
  | 'policy'
  | 'reduction'
  | 'transition'
  | 'emit-destination'
  | 'admission'
  | 'admission-value'
  | 'stage'
  | 'machine'
  | 'lifted'
  | 'states'
  | 'for-range'
  | 'for-fields'
  | 'for-table'
  | 'ref'
  | 'ref-table'
  | 'carried'

/** A constructor that gives back the object it is handed, so that a class under it writes its private field on that object. */
class Handed {
  constructor(value: object) {
    return value
  }
}

class Stamp extends Handed {
  readonly #kind: MadeKind
  /** Writes `kind` on `value`; throws for a thing recorded before, which has one kind. */
  constructor(value: object, kind: MadeKind) {
    super(value)
    this.#kind = kind
  }
  static kindOf(value: unknown): MadeKind | undefined {
    return ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
      #kind in value
      ? value.#kind
      : undefined
  }
}

/**
 * Records that this copy made `value`, as a `kind`, freezes it and gives it
 * back. In that order: an engine may refuse a new private field on an object
 * that takes no more properties. A proxy is given with the `target` it stands
 * before, which is what is frozen: one frozen through the proxy costs a trap
 * for each property.
 */
export const made = <T extends object>(
  kind: MadeKind,
  value: T,
  target: object = value,
): T & Authentic<T> => {
  new Stamp(value, kind)
  freeze(target)
  // cast: the record just written is what the mark says; `isAuthentic` reads it back.
  return value as T & Authentic<T>
}

/** The kind this copy made `value` as; none where it did not make it. */
export const madeAs: (value: unknown) => MadeKind | undefined = /* @__PURE__ */ (() =>
  Stamp.kindOf)() // at load

/** In the type alone. A private member, since a spread copy keeps every public one: `{ ...part }` is no `Authentic`. */
declare abstract class Mark {
  private readonly made: true
}

/** A `T` found to be one this copy made. Only `made`, `isAuthentic` and `authentic` give one, so what takes it cannot be handed a part nobody asked about. */
export type Authentic<T> = T & Mark

/** Whether this copy made `value` as a `kind`. The mark is in the type alone: the record is what is asked. */
export const isAuthentic = <T>(kind: MadeKind, value: T): value is T & Authentic<T> =>
  madeAs(value) === kind

/** Whether `value` is what a path has under a name of its own (`node`, `segments`), and no field's. */
export const isPathMember = (value: unknown): boolean => {
  const kind = madeAs(value)
  return kind === 'path-member' || kind === 'node'
}

/** The name a path has `value`, a member of its own (`isPathMember`), under. */
export const pathMemberName = (value: unknown): string =>
  typeof value === 'function'
    ? value.name
    : isArray(value)
      ? 'segments'
      : madeAs(value) === 'node'
        ? 'node'
        : 'ast'

/** `value`, once it is found to be one this copy made as a `kind`; throws `refused` where it is not. */
export const authentic = <T extends object>(
  kind: MadeKind,
  value: T,
  refused: string,
): Authentic<T> => {
  if (!isAuthentic(kind, value)) throw new Error(refused)
  return value
}
