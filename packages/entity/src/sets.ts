/**
 * `Entity.sets`: members whose value is the write's context, never its
 * input, and the writes that set them. A module apart from `Entity.define`,
 * so a page that defines Entities and sets none keeps no expression reader.
 */
import { Path } from '@doeixd/metakit'
import { Option, Schema, SchemaAST } from 'effect'
import { isExpr } from '@doeixd/metakit/build'
import type { ContextValue } from './context.js'
import { extend } from './descriptor.js'
import { originTagged } from './expr/operand.js'
import type { AnyEntity, EntityMember, EntitySets } from './index.js'
import { put } from './record.js'
import { SchemaShape } from './shape.js'

/** The writes that set a member: every insert (`create`), or every insert and update (`write`). */
export type SetOn = 'create' | 'write'

export type { ContextValue }

/** One member `Entity.sets` names: its value, and the writes that set it. */
export interface EntitySet {
  readonly value: ContextValue
  readonly on: SetOn
}

const fail = (entity: AnyEntity, message: string): never => {
  throw new Error(`Entity "${entity.name}": ${message}`)
}

/** How a field's values are stored, nulls aside: as text, as a number, or otherwise. */
const storedAs = (schema: Schema.Top): 'text' | 'number' | 'other' => {
  const stored = SchemaShape.present(Schema.toEncoded(schema).ast)
  if (stored.every(SchemaShape.isText)) return 'text'
  if (stored.every(SchemaAST.isNumber)) return 'number'
  return 'other'
}

const termOf = (value: unknown): unknown =>
  isExpr(value) && 'term' in value ? value.term : undefined

/**
 * `value` checked against the member `key` it sets, as `Entity.sets` was
 * given them: a relation takes `Expr.viewer` of its target, a field stored as
 * text the viewer's id, a field stored as a number the time.
 */
export const checkedSet = (
  entity: AnyEntity,
  key: string,
  value: unknown,
  on: unknown,
): EntitySet => {
  if (on !== 'create' && on !== 'write') {
    return fail(entity, `sets "${key}" on ${String(on)}; say on: 'create' or on: 'write'`)
  }
  if (key === 'id') return fail(entity, 'sets the id, which the client names')
  if (Object.hasOwn(entity.sets, key)) return fail(entity, `"${key}" is set already`)
  const term = termOf(value)
  if (term !== 'viewer' && term !== 'now' && term !== 'viewerPath') {
    return fail(
      entity,
      `sets "${key}" to what is no value of the write's context (Expr.viewer, a path from it, Expr.now); a value from the input is a computed assignment`,
    )
  }
  const context = value as ContextValue
  const relations: Readonly<Record<string, EntityMember>> = entity.relations
  const fields: Readonly<Record<string, EntityMember>> = entity.fields
  const member = Object.hasOwn(relations, key)
    ? relations[key]
    : Object.hasOwn(fields, key)
      ? fields[key]
      : undefined
  if (member === undefined) {
    return fail(entity, `sets "${key}", which is not a field or relation`)
  }
  if (member._tag === 'Relation') {
    if (member.cardinality !== 'one') return fail(entity, `sets "${key}", a many relation`)
    const target = member.target()
    if (context.term !== 'viewer' || context.entity.token !== target.identity.token) {
      return fail(entity, `sets the relation "${key}" to what is not Expr.viewer(${target.name})`)
    }
    return { value: context, on }
  }
  const stored = storedAs(member.schema as Schema.Top)
  switch (context.term) {
    case 'now':
      if (stored !== 'number') {
        fail(entity, `sets "${key}" to the time, but it is not stored as a number`)
      }
      break
    case 'viewer':
      if (stored !== 'text') {
        fail(entity, `sets "${key}" to the viewer's id, but it is not stored as text`)
      }
      break
    case 'viewerPath':
      Option.map(originTagged(Path.nodeOf(context), 'ViewerHop'), ({ field }) => {
        if (stored === 'other' || storedAs(field.schema) !== stored) {
          fail(
            entity,
            `sets "${key}" to what ${field.owner.name}.${field.key} holds, which it is not stored as`,
          )
        }
      })
      break
  }
  return { value: context, on }
}

/**
 * Says which members take their value from the write's context, never its
 * input: `Expr.viewer(User)`, whoever asks (a `one` relation to a User, or a
 * field holding their id), and `Expr.now`, when (a field stored as a
 * number). `on` says which writes set them: `'create'`, every insert, or
 * `'write'`, every insert and every update.
 *
 * ```ts
 * const Post = Blog.Post.pipe(
 *   Entity.sets({ author: Expr.viewer(User), createdAt: Expr.now }, { on: 'create' }),
 *   Entity.sets({ editedAt: Expr.now }, { on: 'write' }),
 * )
 * ```
 *
 * Every write of the Entity follows from it: a server writes the values and
 * a client predicts them, and a write whose input sets one is refused where
 * it is declared. Refused here: the id, a member set already, a `many`
 * relation, a relation set to anything but the viewer of its target, and a
 * field that cannot hold its value. Added after `Entity.relate` to set a
 * relation.
 */
export const sets =
  <E extends AnyEntity>(values: EntitySets<E>, options: { readonly on: SetOn }) =>
  (entity: E): E => {
    const given: Readonly<Record<string, unknown>> = values
    const added: Record<string, EntitySet> = {}
    for (const [key, value] of Object.entries(given)) {
      if (value === undefined) continue
      put(added, key, checkedSet(entity, key, value, options.on))
    }
    extend(entity, { sets: added })
    return entity
  }
