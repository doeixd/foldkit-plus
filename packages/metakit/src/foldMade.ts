/**
 * The identities a Rows node depends on: the fold and its source. A custom
 * fold is known by its owner, a related source by the slot this copy gave it.
 */
import { Option } from 'effect'
import { made, madeAs } from './made.js'
import type { Fold } from './nodeTree.js'
import { descriptorOf, facts, freeze, ownKeys, ownSymbols, table } from './platform.js'

const owners = /* @__PURE__ */ facts<Fold, string>() // state: who built a fold with a reading of its own; each entry dies with its fold

/**
 * `fold`, frozen with each thing it carries (`Machine.each`'s checks of its row, under a symbol) and
 * recorded as one this copy built, with the `owner` of a reading of its own. A copy of it is not recorded.
 * What it carries is frozen one level deep: whoever builds a fold freezes the parts of what it carries
 * (`unfrozenIn`, test/support/frozenReach.ts, finds one left open).
 */
const record = <F extends Fold>(fold: F, owner?: string): F => {
  if (madeAs(fold) !== undefined)
    throw new Error(
      `[metakit] the fold "${fold.id}" is recorded already, and a fold has one reading`,
    )
  if (owner !== undefined) owners.set(fold, owner)
  const keys = ownKeys(fold)
  for (let at = 0; at < keys.length; at++) freeze(descriptorOf(fold, keys[at]!)?.value)
  return made('fold', fold)
}

/**
 * `fold`, recorded as one the kernel built, so `unknownFold` accepts it.
 * Only the kernel's own fold constructors call it; it is not exported from
 * `node.ts`. The record travels with each fold, so no reader imports the
 * table of folds.
 */
export const kernelFold = <F extends Fold>(fold: F): F => record(fold)

/**
 * `fold`, recorded as one `owner` built under a kernel name with a reading
 * of its own (`Machine.each`'s guard and patch), so `unknownFold` accepts
 * it. Its name does not say its reading, so the node key names it by its
 * identity, no artifact carries it and SQL refuses it (`ownerOf`). The
 * prover and the other readers that read a fold by its id still read its
 * `where` and its writes as the kernel fold's: its own reading must agree
 * with the kernel's there. A fold already recorded throws.
 */
export const ownFold = <F extends Fold>(owner: string, fold: F): F => record(fold, owner)

/** Who built `fold` with a reading of its own (`ownFold`); none for the kernel's folds. */
export const ownerOf = (fold: Fold): Option.Option<string> =>
  Option.fromUndefinedOr(owners.get(fold))

/** What a node holds of a relation. `slot` is the relation; `name` is for people. */
export interface RelationRef {
  readonly name: string
  /** The symbol, unique per relation made, under which a row holds this relation's rows. */
  readonly slot: symbol
  /** The relation's declared cardinality; no reader bounds the rows by it, since nothing checks the rows held against it. */
  readonly cardinality?: 'one' | 'optional' | 'many' | undefined
}

// Symbols cannot be weak keys on every engine. Keep one entry per symbol for
// both literal identity and source recognition. Only a fresh slot gets a name.
const freshSymbol = Symbol
const symbols = /* @__PURE__ */ table<
  symbol,
  { readonly id: number; readonly name: string | undefined }
>() // state: this copy's literal keys and relation slots
let nextSymbol = 0 // state: numbers each symbol once for in-process node keys

/** Naming a literal by a symbol it carries never makes that symbol a relation slot. */
export const symbolOf = (key: symbol): number => {
  const known = symbols.get(key)
  if (known !== undefined) return known.id
  const id = ++nextSymbol
  symbols.set(key, { id, name: undefined })
  return id
}

/** Whether this copy made the key for a fold's related source. */
export const isRelationSlot = (key: PropertyKey): boolean =>
  typeof key === 'symbol' && symbols.get(key)?.name !== undefined

/** A relation known by nothing but the value this gives: two calls with one name are two relations. */
export const relationRef = (
  name: string,
  cardinality?: RelationRef['cardinality'],
): RelationRef => {
  if (typeof name !== 'string') throw new TypeError('[metakit] a relation name must be text')
  const slot = freshSymbol(name)
  symbols.set(slot, { id: ++nextSymbol, name })
  return made(
    'relation',
    freeze({ name, slot, ...(cardinality === undefined ? {} : { cardinality }) }),
  )
}

/** `row` with `rows` as the rows `relation` reaches from it; `whole` says whether they are all of them. */
export const withRelated = <Row extends object>(
  row: Row,
  relation: RelationRef,
  rows: ReadonlyArray<unknown>,
  whole: boolean,
): Row => ({ ...row, [relation.slot]: { rows, whole } })

/** The segment that stands for `relation`'s rows in a footprint, and in text. No row holds them under it. */
export const relatedSegment = (relation: string): string => `<${relation}`

type Held = Readonly<Record<PropertyKey, unknown>>

/** What `row` holds under `relation`'s slot, not yet checked: none where it holds nothing there. */
export const readRelated = (row: Held, relation: RelationRef): Option.Option<unknown> =>
  Object.hasOwn(row, relation.slot) ? Option.fromUndefinedOr(row[relation.slot]) : Option.none()

/**
 * Why a row that holds nothing under `relation`'s slot is not one nobody gave
 * rows: it holds some under the relation's name, or under another relation of
 * that name (the same definition run twice, as a reloaded module does).
 */
export const misplacedRows = (row: Held, relation: RelationRef): Option.Option<string> => {
  const { name } = relation
  const attach = `give the rows with Relation.withRows and the relation the term was built from`
  if (Object.hasOwn(row, relatedSegment(name))) {
    return Option.some(
      `the row holds a key "${relatedSegment(name)}", which is no place for the rows of "${name}"; ${attach}`,
    )
  }
  return ownSymbols(row).some(key => symbols.get(key)?.name === name)
    ? Option.some(`the row holds the rows of another relation named "${name}"; ${attach}`)
    : Option.none()
}
