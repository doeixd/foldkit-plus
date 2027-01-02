/** The members of `Relation`: what the owner sees, one or many of `target`. Used inside `Entity.relate`. */
import { Option } from 'effect'
import type {
  AnyEntity,
  EntityInput,
  EntityRelation,
  NestedInput,
  OneOptions,
  RelationInput,
  RelationSpec,
} from './index.js'

/** A `one` relation to `target`: optional or not, and what a delete of its target does. */
export function one<Target extends AnyEntity>(target: Target): RelationSpec<Target, 'one', false>
export function one<Target extends AnyEntity, const Optional extends boolean>(
  target: Target,
  options: OneOptions<Optional> & { readonly optional: Optional },
): RelationSpec<Target, 'one', Optional>
export function one<Target extends AnyEntity>(
  target: Target,
  options: OneOptions<false>,
): RelationSpec<Target, 'one', false>
export function one(
  target: AnyEntity,
  options?: OneOptions<boolean>,
): RelationSpec<AnyEntity, 'one', boolean> {
  const onDelete = options?.onDelete
  const authorizedBy = options?.authorizedBy
  if (
    onDelete !== undefined &&
    onDelete !== 'cascade' &&
    onDelete !== 'restrict' &&
    onDelete !== 'setNull'
  )
    throw new Error(
      `[foldkit-entity] Relation.one(${target.name}): onDelete is 'cascade', 'restrict' or 'setNull'; ${String(onDelete)} is not one`,
    )
  if (onDelete === 'setNull' && options?.optional !== true)
    throw new Error(
      `[foldkit-entity] Relation.one(${target.name}): onDelete: 'setNull' clears the link, so it needs optional: true`,
    )
  if (authorizedBy !== undefined && authorizedBy !== 'child' && authorizedBy !== 'parent')
    throw new Error(
      `[foldkit-entity] Relation.one(${target.name}): authorizedBy is 'child' or 'parent'; ${String(authorizedBy)} is not one`,
    )
  const changes = onDelete === 'cascade' || onDelete === 'setNull'
  if (authorizedBy !== undefined && !changes)
    throw new Error(
      `[foldkit-entity] Relation.one(${target.name}): authorizedBy says who lets a delete take the row or clear its link, so it needs onDelete: 'cascade' or 'setNull'`,
    )
  return {
    target,
    cardinality: 'one',
    optional: options?.optional ?? false,
    onDelete: Option.fromUndefinedOr(onDelete),
    authorizedBy: changes ? Option.some(authorizedBy ?? 'child') : Option.none(),
  }
}

/** For `Entity.input`: the input key holds this relation's target id, or ids for a `many`. */
export const input = <R extends EntityRelation<any, any, any, any, any>>(
  relation: R,
): RelationInput<R> => Object.freeze({ _tag: 'RelationInput', relation })

/**
 * For `Entity.input`: the input key holds the relation's target itself, written
 * through `input`, an `Entity.input` of the target. A `many` holds a list.
 */
export const nested = <
  R extends EntityRelation<any, any, any, any, any>,
  I extends EntityInput<any, any, any>,
>(
  relation: R,
  input: I,
): NestedInput<R, I> => Object.freeze({ _tag: 'NestedInput', relation, input })

/** A `many` relation to `target`. */
export const many = <Target extends AnyEntity>(
  target: Target,
): RelationSpec<Target, 'many', false> => ({
  target,
  cardinality: 'many',
  optional: false,
  onDelete: Option.none(),
  authorizedBy: Option.none(),
})
