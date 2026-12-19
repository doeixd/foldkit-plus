/**
 * Selections: the fields a Surface picks of an entity (nested through
 * relations, paged through connections), the requirement graph they imply,
 * and their assembly from the normalized store.
 */
import { Option, Schema } from 'effect'
import * as Domain from 'foldkit-entity'
import type { RelationRequirement } from './requirement.js'
import {
  Entity,
  type AnySchema,
  type EntityDescriptor,
  type EntityRef,
  type RefPage,
} from './entity.js'
import type { QueryWindow } from './query.js'
import { own, put } from './record.js'
import * as SelectionMembers from './selectionMembers.js'
import { aliasedField, isRefPage, relationAlias, relationShape, targetsOf } from './relation.js'
import {
  entityKey,
  isFieldStale,
  isFieldUnavailable,
  isTombstone,
  readField,
  type EntityStore,
} from './store.js'

/** One page of a paginated relation with each target assembled through a nested selection. */
export interface Page<Item> {
  readonly items: ReadonlyArray<Item>
  readonly hasNext: boolean
  readonly hasPrevious: boolean
}

/**
 * The fields a projection reads of one entity, plus the slice it reads of each
 * relation's target. `Shape` tells a parent selection whether this one is a
 * paginated relation (`connection`) or a plain entity slice (`entity`).
 */
export interface Selection<
  Value,
  Name extends string = string,
  Shape extends 'entity' | 'connection' = 'entity' | 'connection',
> {
  readonly entity: Name
  readonly fields: readonly string[]
  /** A pure codec: entity fields carry no decoding or encoding services. */
  readonly schema: Schema.Codec<Value, unknown, never, never>
  /** Pagination windows for nested relation fields, keyed by field name. */
  readonly connections?: Readonly<Record<string, QueryWindow>> | undefined
  /** The slice required of each nested relation's target, keyed by field name. */
  readonly relations?: Readonly<Record<string, RelationRequirement>> | undefined
  /** Present when this selection is itself a paginated relation. */
  readonly window?: QueryWindow | undefined
  /** Phantom: see `Shape`. */
  readonly shape?: Shape | undefined
}

/** Flattens a mapped type so hovers show the picked fields, not the machinery. */
type Simplify<T> = T extends infer O ? { readonly [K in keyof O]: O[K] } : never

/** The value a Selection reads: `Selection.Value<typeof ProjectCard>`. */
export type SelectionValueOf<S> = S extends Selection<infer V, any, any> ? V : never

/** The nested selections a relation field admits: of its target entity, in the shapes its value takes. */
type NestedFor<Field> =
  Exclude<Field, null | undefined> extends ReadonlyArray<EntityRef<infer Name, any>>
    ? Selection<unknown, Name, 'entity' | 'connection'>
    : Exclude<Field, null | undefined> extends RefPage<infer Name, any>
      ? Selection<unknown, Name, 'entity' | 'connection'>
      : Exclude<Field, null | undefined> extends EntityRef<infer Name, any>
        ? Selection<unknown, Name, 'entity'>
        : never

/** What a selection of an entity with fields `F` may pick: `true` per scalar, a nested selection per relation. */
export type SelectionOf<F extends Schema.Struct.Fields> = {
  readonly [K in keyof F]?: true | NestedFor<Schema.Schema.Type<F[K]>>
}

/** `T | null` when the field admits `null` or `undefined` (both assemble to `null`). */
type Nullable<Field, T> = [Extract<Field, null | undefined>] extends [never] ? T : T | null

/** A nested selection's value takes the shape of the field it selects through. */
type NestedValue<Field, Sel> =
  Sel extends Selection<infer V, string, 'connection'>
    ? Nullable<Field, V>
    : Sel extends Selection<infer V, string, 'entity'>
      ? Nullable<
          Field,
          Exclude<Field, null | undefined> extends ReadonlyArray<EntityRef<any, any>>
            ? ReadonlyArray<V>
            : Exclude<Field, null | undefined> extends RefPage<any, any>
              ? Page<V>
              : V
        >
      : never

/** The value a selection `Sel` of fields `F` reads. */
export type SelectionValue<F extends Schema.Struct.Fields, Sel> = Simplify<{
  readonly [K in keyof Sel & keyof F]: Sel[K] extends true
    ? Schema.Schema.Type<F[K]>
    : NestedValue<Schema.Schema.Type<F[K]>, Sel[K]>
}>

// Built once per item schema, as `remoteDataSchema` is: a query projection is
// rebuilt on every Model change.
const pageSchemas = new WeakMap<object, AnySchema>()

export const pageSchema = (item: AnySchema): AnySchema => {
  const cached = pageSchemas.get(item)
  if (cached !== undefined) return cached
  const built = Schema.Struct({
    items: Schema.Array(item),
    hasNext: Schema.Boolean,
    hasPrevious: Schema.Boolean,
  }) as unknown as AnySchema
  pageSchemas.set(item, built)
  return built
}

/** The requirement a nested selection contributes for its relation's target. */
export const relationOf = (selection: Selection<unknown>): RelationRequirement => ({
  entity: selection.entity,
  fields: selection.fields,
  ...(selection.connections === undefined ? {} : { windows: selection.connections }),
  ...(selection.relations === undefined ? {} : { relations: selection.relations }),
})

const fromEntitySelections = new WeakMap<object, Selection<unknown>>()

/**
 * `Selection.from`: the Remote Selection of a `foldkit-entity` Selection: the
 * same members, read from Remote's store. `true` on a relation reads its refs,
 * as it does here.
 */
export const selectionFrom = <Name extends string, S extends Schema.Constraint>(
  selection: Domain.Selection<Name, unknown, S>,
): Selection<S['Type'], Name, 'entity'> => {
  // Compiled once per Entity Selection: `Data.get` and `Data.query` are called
  // with one on every render, and Remote caches its reads by the Selection's identity.
  const compiled = fromEntitySelections.get(selection)
  if (compiled !== undefined) return compiled as never
  const spec: Record<string, true | Selection<unknown>> = {}
  for (const [key, selected] of Object.entries(
    selection.members as Readonly<
      Record<
        string,
        | true
        | Domain.Selection<string, unknown, Schema.Constraint>
        | Domain.SelectionPage<string, Schema.Constraint>
      >
    >,
  ))
    put(
      spec,
      key,
      selected === true
        ? true
        : Domain.SelectionPageTypeId in selected
          ? // A page of a `many` relation is Remote's relation connection.
            selectionConnection(
              Entity.from(selected.selection.entity as never),
              selected.window,
              selectionFrom(selected.selection) as never,
            )
          : selectionFrom(selected),
    )
  const remote = selectionMake(Entity.from(selection.entity as never), spec as never)
  // Each member as Remote reads it, assembled as the Entity Selection is: a
  // variant Entity's with `_tag` is the union of its cases.
  const made: Selection<unknown> = {
    ...(remote as Selection<unknown>),
    schema: Domain.Entity.selectionSchema(
      selection.entity,
      (remote.schema as unknown as Schema.Struct<Schema.Struct.Fields>).fields,
    ) as Schema.Codec<unknown, unknown, never, never>,
  }
  fromEntitySelections.set(selection, made)
  return made as never
}

/**
 * `Selection.make`: the fields to read of `entity`. A nested `Selection` on a
 * relation field reads through the ref (or refs, or page of refs) the field
 * holds into the target's fields; a scalar field cannot take one.
 */
export const selectionMake = <
  Name extends string,
  F extends Schema.Struct.Fields,
  const Sel extends SelectionOf<F>,
>(
  entity: EntityDescriptor<Name, F>,
  selection: Sel,
): Selection<SelectionValue<F, Sel>, Name, 'entity'> => {
  if (Object.keys(selection).length === 0) {
    throw new Error(`Selection.make: a selection of "${entity.name}" picks at least one field`)
  }
  const picked: Record<string, AnySchema> = {}
  // The names read: a field's own, or the alias a page of a list is read under.
  const names: string[] = []
  const connections: Record<string, QueryWindow> = {}
  const relations: Record<string, RelationRequirement> = {}
  for (const key of Object.keys(selection)) {
    const choice = (selection as Record<string, unknown>)[key]
    if (choice === true) {
      put(picked, key, entity.fields[key] as AnySchema)
      names.push(key)
      continue
    }
    const nested = choice as Selection<unknown>
    const shape = relationShape(entity.fields[key] as Schema.Top)
    if (shape === undefined) {
      throw new Error(
        `Selection.make: "${key}" on "${entity.name}" is not a relation field, so it cannot take a nested selection`,
      )
    }
    if (nested.entity !== shape.entity) {
      throw new Error(
        `Selection.make: "${key}" on "${entity.name}" refers to "${shape.entity}", not "${nested.entity}"`,
      )
    }
    const nullable = (codec: AnySchema): AnySchema =>
      shape.nullable ? (Schema.NullOr(codec) as unknown as AnySchema) : codec
    if (nested.window !== undefined) {
      // A connection: the nested selection already carries its page codec. A page
      // of a whole list is read under its alias, so the list can be read beside it;
      // a field that is always a page has nothing to be beside.
      const name = shape.kind === 'many' ? relationAlias(key, nested.window) : key
      names.push(name)
      put(connections, name, nested.window)
      put(picked, key, nullable(nested.schema as AnySchema))
      if (nested.fields.length > 0) put(relations, name, relationOf(nested))
      continue
    }
    names.push(key)
    const item = nested.schema as AnySchema
    const read =
      shape.kind === 'many'
        ? (Schema.Array(item) as unknown as AnySchema)
        : shape.kind === 'page'
          ? pageSchema(item)
          : item
    put(picked, key, nullable(read))
    put(relations, key, relationOf(nested))
  }
  return {
    entity: entity.name,
    fields: names,
    schema: Schema.Struct(picked) as unknown as Schema.Codec<
      SelectionValue<F, Sel>,
      unknown,
      never,
      never
    >,
    ...(Object.keys(connections).length === 0 ? {} : { connections }),
    ...(Object.keys(relations).length === 0 ? {} : { relations }),
  }
}

/**
 * `Selection.connection`: a paginated relation: one page of refs to `entity`
 * with a window, or, with a nested selection, one page of targets assembled
 * through it.
 */
export const selectionConnection = (<
  Name extends string,
  F extends Schema.Struct.Fields,
  Item = never,
>(
  entity: EntityDescriptor<Name, F>,
  window: QueryWindow,
  selection?: Selection<Item, Name, 'entity'>,
): Selection<RefPage<Name, F> | Page<Item>, Name, 'connection'> => {
  if (selection !== undefined && selection.entity !== entity.name) {
    throw new Error(
      `Selection.connection: a page of "${entity.name}" cannot select "${selection.entity}"`,
    )
  }
  return {
    entity: entity.name,
    fields: selection?.fields ?? [],
    schema: (selection === undefined
      ? Entity.refPage(entity)
      : pageSchema(selection.schema as AnySchema)) as unknown as Schema.Codec<
      RefPage<Name, F> | Page<Item>,
      unknown,
      never,
      never
    >,
    window,
    ...(selection?.connections === undefined ? {} : { connections: selection.connections }),
    ...(selection?.relations === undefined ? {} : { relations: selection.relations }),
  }
}) as {
  <Name extends string, F extends Schema.Struct.Fields>(
    entity: EntityDescriptor<Name, F>,
    window: QueryWindow,
  ): Selection<RefPage<Name, F>, Name, 'connection'>
  <Name extends string, F extends Schema.Struct.Fields, Item>(
    entity: EntityDescriptor<Name, F>,
    window: QueryWindow,
    selection: Selection<Item, NoInfer<Name>, 'entity'>,
  ): Selection<Page<Item>, Name, 'connection'>
}

// A namespace, not an object, so a page keeps only the members it reads (rule 29);
// exported under the interface's name.
export { SelectionMembers as Selection }

interface Assembled {
  readonly values: unknown
  readonly refreshing: boolean
}

/**
 * Reads an entity's selected fields out of the store, following each nested
 * relation into its targets. `undefined` means some field, at any depth, is
 * not present yet. A tombstoned target reads as `null` (or is dropped from a
 * list), so the Selection's codec decides whether that is a failure.
 */
export const assemble = (
  store: EntityStore,
  key: string,
  requirement: RelationRequirement,
): Assembled | undefined => {
  const values: Record<string, unknown> = {}
  let refreshing = false
  for (const field of requirement.fields) {
    const value = readField(store, key, field)
    if (Option.isNone(value)) return undefined
    refreshing ||= isFieldStale(store, key, field)
    // A page read under an alias is the value of the field the alias reads.
    const relation = own(requirement.relations, field)
    if (relation === undefined) {
      put(values, aliasedField(field), value.value)
      continue
    }
    const nested = assembleRelation(store, value.value, relation)
    if (nested === undefined) return undefined
    put(values, aliasedField(field), nested.values)
    refreshing ||= nested.refreshing
  }
  return { values, refreshing }
}

/**
 * The first field `requirement` reads, at any depth, that the server settled
 * without a value, as `Entity:id.field`. A read that consults it says why it
 * cannot assemble rather than waiting on a field nothing will fetch.
 */
export const unavailableOf = (
  store: EntityStore,
  key: string,
  requirement: RelationRequirement,
): string | undefined => {
  for (const field of requirement.fields) {
    if (isFieldUnavailable(store, key, field)) return `${key}.${field}`
    const relation = requirement.relations?.[field]
    if (relation === undefined) continue
    const value = readField(store, key, field)
    if (Option.isNone(value) || value.value === null || value.value === undefined) continue
    for (const ref of targetsOf(value.value, relation)) {
      const found = unavailableOf(store, entityKey(ref.entity, ref.id), relation)
      if (found !== undefined) return found
    }
  }
  return undefined
}

const assembleTarget = (
  store: EntityStore,
  ref: { readonly entity: string; readonly id: string },
  relation: RelationRequirement,
): Assembled | 'absent' | undefined => {
  const key = entityKey(ref.entity, ref.id)
  return isTombstone(store, key) ? 'absent' : assemble(store, key, relation)
}

/** Assembles the targets a relation value refers to, in the value's own shape. */
const assembleRelation = (
  store: EntityStore,
  value: unknown,
  relation: RelationRequirement,
): Assembled | undefined => {
  if (value === null || value === undefined) return { values: null, refreshing: false }
  const targets: unknown[] = []
  let refreshing = false
  for (const ref of targetsOf(value, relation)) {
    const target = assembleTarget(store, ref, relation)
    if (target === undefined) return undefined
    if (target === 'absent') continue
    targets.push(target.values)
    refreshing ||= target.refreshing
  }
  if (typeof value === 'string') {
    return { values: targets.length === 0 ? null : targets[0], refreshing }
  }
  if (isRefPage(value)) {
    return {
      values: { items: targets, hasNext: value.hasNext, hasPrevious: value.hasPrevious },
      refreshing,
    }
  }
  return { values: targets, refreshing }
}
