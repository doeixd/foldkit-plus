/**
 * How text compares when a query orders by it, declared rather than left to
 * the backend. Left unsaid, SQLite compares bytes, Postgres follows the
 * database's locale and a JavaScript sort follows UTF-16 code units, so the
 * same body could order the same rows three ways. A declared collation is one
 * every interpreter that can honour it compiles to the same order, and one
 * that cannot refuses.
 *
 * It is a trait of a field (`Entity.annotateMembers({ title: Collation.of(
 * Collation.binary) })`), so most queries declare nothing; an order term may
 * override it (`Order.asc(field, { collation })`).
 */
import { Match, Option } from 'effect'
import { Metadata } from 'foldkit-metadata'
import * as CollationMembers from './collationMembers.js'

export type Collation =
  /** By code point: SQLite `BINARY`, Postgres `COLLATE "C"`. */
  | { readonly _tag: 'Binary' }
  /** ASCII letters folded to lower case, then by code point: SQLite `NOCASE`, Postgres `lower(x COLLATE "C")`. */
  | { readonly _tag: 'AsciiFold' }
  /** The backend's collation by this name: ordered by the server, never by a client. */
  | { readonly _tag: 'Locale'; readonly locale: string }

const key = Metadata.key<Collation>('foldkit-entity/collation', {
  // The last collation attached wins: a later annotation refines an earlier one.
  merge: collations => collations.slice(-1),
  summarize: collation => collation._tag,
})

/** A collation name a backend can be told, and nothing that could be read as SQL. */
const localeName = /^[A-Za-z0-9_.@-]{1,64}$/

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
// Exported under the type's name; `export * as` would make the type's name one
// the declaration emitter refuses.
export { CollationMembers as Collation }

/** By code point: SQLite `BINARY`, Postgres `COLLATE "C"`. */
export const binary: Collation = Object.freeze({ _tag: 'Binary' })
/** ASCII letters folded to lower case, then by code point. */
export const asciiFold: Collation = Object.freeze({ _tag: 'AsciiFold' })
/** The backend's collation by this name: ordered by the server, never by a client. */
export const locale = (locale: string): Collation => {
  // A list of one name passes the pattern as its text would, so the type is asked too.
  if (typeof locale !== 'string' || !localeName.test(locale)) {
    throw new Error(`[foldkit-entity] Collation.locale: "${locale}" is not a collation name`)
  }
  return Object.freeze({ _tag: 'Locale', locale })
}

const tags: { readonly [Tag in Collation['_tag']]: true } = {
  Binary: true,
  AsciiFold: true,
  Locale: true,
}

/** Whether a value says it is a collation. A `Locale`'s name is still to be checked. */
export const isCollation = (value: unknown): value is Collation =>
  typeof value === 'object' &&
  value !== null &&
  '_tag' in value &&
  typeof value._tag === 'string' &&
  Object.hasOwn(tags, value._tag)

/**
 * A collation a caller gave, as this module makes it. A collation is plain
 * data, so one written out or decoded is taken by what it says, its name
 * checked as `Collation.locale` checks it.
 */
export const checked = (given: Collation): Collation => {
  if (!isCollation(given)) {
    throw new Error(
      '[foldkit-entity] not a Collation: it is Collation.binary, Collation.asciiFold or Collation.locale(name)',
    )
  }
  return Match.valueTags(given, {
    Binary: () => binary,
    AsciiFold: () => asciiFold,
    Locale: named => locale(named.locale),
  })
}

/** Member metadata: how a text field orders, wherever a query orders by it. */
export const of = (collation: Collation): Metadata => key.of(checked(collation))

/** The collation a member's metadata declares, if any. */
export const declared = (metadata: Metadata): Option.Option<Collation> =>
  Option.fromUndefinedOr(key.get(metadata)[0])

/**
 * Text as `asciiFold` compares it: ASCII letters lowercased, every other
 * character as it is, which is what SQLite's `lower` does without ICU and so
 * what compiled SQL folds to. `toLowerCase` would fold `É` to `é` here and not
 * there. An operator implementing `asciiFold` folds with this.
 */
export const foldAscii = (text: string): string =>
  text.replace(/[A-Z]+/g, upper => upper.toLowerCase())
