/**
 * A relation as a node names it, and the one place its rows are put on a row
 * and read from one. Related rows are what the environment knows about a row,
 * not data the row holds: they sit under the relation's own symbol, so no
 * Schema declares them, no equality compares them and no name can stand for them.
 */
import { Option } from 'effect'
import { made } from './made.js'
import { freeze, ownSymbols, table } from './platform.js'

/** What a node holds of a relation. `slot` is the relation; `name` is for people. */
export interface RelationRef {
  readonly name: string
  /** The symbol, unique per relation made, under which a row holds this relation's rows. */
  readonly slot: symbol
  /** The relation's declared cardinality; no reader bounds the rows by it, since nothing checks the rows held against it. */
  readonly cardinality?: 'one' | 'optional' | 'many' | undefined
}

// Kept as long as the program runs, since not every engine takes a symbol as a weak key: an application
// that makes relations in a loop, and not once in a module, keeps one entry here for each it ever made.
const slots = table<symbol, true>() // state: the symbol of each relation this copy made

/** Whether `key` is the symbol of a relation this copy made. What a row holds there is told about the row, and no part of it. */
export const isRelationSlot = (key: PropertyKey): boolean =>
  typeof key === 'symbol' && slots.get(key) === true

/** A relation known by nothing but the value this gives: two calls with one name are two relations. */
export const relationRef = (
  name: string,
  cardinality?: RelationRef['cardinality'],
): RelationRef => {
  const slot = Symbol(name)
  slots.set(slot, true)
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
  return ownSymbols(row).some(key => key.description === name && isRelationSlot(key))
    ? Option.some(`the row holds the rows of another relation named "${name}"; ${attach}`)
    : Option.none()
}
