/**
 * What this copy of the package made, by kind. A `_tag` or a `Symbol.for` mark
 * on a value is a claim: decoded data can carry either, since Effect's JSON
 * codec turns a key's text back into the symbol. Only a record no value can
 * reach is proof, so whatever reads a value as a member, an Entity, an order
 * term, a query, a state or a Selection asks here. The package exports none of it.
 */
import type { AnyQuery } from './expr/query.js'
import type { ChosenOrder, OrderTerm } from './expr/order.js'
import { EntityTypeId, SelectionPageTypeId, SelectionTypeId } from './ids.js'
import type {
  AnyEntity,
  Cardinality,
  EntityDerived,
  EntityField,
  EntityMember,
  EntityRelation,
  Selection,
  SelectionPage,
} from './index.js'
import type { AnyRefinement } from './refine.js'
import type { Schema } from 'effect'

/** The kinds of thing the record names, and what each is. */
interface Made {
  readonly field: EntityField<string, string, Schema.Constraint>
  readonly relation: EntityRelation<string, string, AnyEntity, Cardinality, boolean>
  readonly derived: EntityDerived<string, string, Schema.Constraint>
  readonly entity: AnyEntity
  readonly refinement: AnyRefinement
  readonly term: OrderTerm
  readonly chosen: ChosenOrder
  readonly query: AnyQuery
  readonly selection: Selection<string, any, Schema.Top>
  readonly page: SelectionPage<string, Schema.Constraint>
}
type Kind = keyof Made

const words: { readonly [K in Kind]: string } = {
  field: 'a field',
  relation: 'a relation',
  derived: 'a derived member',
  entity: 'an Entity',
  refinement: 'a state of an Entity',
  term: 'an order term',
  chosen: 'a chosen order',
  query: 'a query',
  selection: 'a Selection',
  page: 'a page of a Selection',
}

const kinds = new WeakMap<object, Kind>()

/** Freezes `value`, which this package has just built, and records it as a `kind`. */
export const enroll = <T extends object>(kind: Kind, value: T): T => {
  kinds.set(value, kind)
  return Object.freeze(value)
}

/** Whether this copy made `value` as a `kind`. */
export const isMade = <K extends Kind>(kind: K, value: unknown): value is Made[K] =>
  typeof value === 'object' && value !== null && kinds.get(value) === kind

/** The refusal of `what` as made elsewhere. It never shows the value, which may be a sender's. */
export const notMadeHere = (step: string, what: string, instead = ''): Error =>
  new Error(
    `[foldkit-entity] ${step}: refused ${what} this copy of foldkit-entity did not make: data that spells one, a copy of one ({ ...it }), or one from a second installed copy of the package${instead}`,
  )

/** `value` as the `kind` this copy made it as; anything else is refused. */
export const asMade = <K extends Kind>(kind: K, step: string, value: unknown): Made[K] => {
  if (!isMade(kind, value)) throw notMadeHere(step, words[kind])
  return value
}

/** What a value says it is, by a member's `_tag` or a mark. */
const claimOf = (value: object): Kind | undefined => {
  const tag = '_tag' in value ? value._tag : undefined
  // tag-check: open, any value a caller passed
  if (tag === 'Field') return 'field'
  // tag-check: open, any value a caller passed
  if (tag === 'Relation') return 'relation'
  if (EntityTypeId in value) return 'entity'
  if (SelectionTypeId in value) return 'selection'
  return SelectionPageTypeId in value ? 'page' : undefined
}

/**
 * Refuses a value that claims to be a member, an Entity or a Selection and was
 * not made here, before a reader takes it for something else. `instead` says
 * what to write where such a value may be meant.
 */
export const refuseUnmade = (step: string, value: unknown, instead?: string): void => {
  if (typeof value !== 'object' || value === null || kinds.has(value)) return
  const kind = claimOf(value)
  if (kind !== undefined) throw notMadeHere(step, words[kind], instead)
}

/**
 * A member with some of its parts changed: the one way to copy a member, since
 * a spread of one is no member of ours.
 */
export const amended = <M extends EntityMember>(
  member: M,
  changes: Partial<Pick<M, 'metadata' | ('schema' & keyof M)>>,
): M => {
  const kind = kinds.get(member)
  if (kind === undefined) throw notMadeHere('a changed member', 'a member')
  return enroll(kind, { ...member, ...changes })
}
