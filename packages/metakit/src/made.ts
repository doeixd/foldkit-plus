/**
 * What this copy of the package made, by kind. A mark on a value (a
 * `Symbol.for` key) is a claim: decoded data can carry one, since Effect's
 * JSON codec turns a key's text back into the symbol. Only a record no value
 * can reach is proof, so a reader that runs a value, or skips a check for it,
 * asks here. No entry of the package exports it.
 */
import { facts } from './platform.js'

/** The kinds of thing a record names; a part of one kind is no proof of another. */
export type MadeKind = 'term' | 'path'

const kinds = /* @__PURE__ */ facts<object, MadeKind>() // state: the kind of each thing this copy made; each entry dies with its thing

/** Records that this copy made `value`, as a `kind`, and gives it back. The caller has frozen what it owns of it. */
export const made = <T extends object>(kind: MadeKind, value: T): T => {
  kinds.set(value, kind)
  return value
}

/** The kind this copy made `value` as; none where it did not make it. */
export const madeAs = (value: unknown): MadeKind | undefined =>
  typeof value === 'object' && value !== null ? kinds.get(value) : undefined
