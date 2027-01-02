/**
 * Binding a Remote entity to a Drizzle table.
 *
 * Adapted from fate's Drizzle integration (MIT, Copyright (c) 2025 Nakazawa
 * Tech); see `THIRD_PARTY_NOTICES.md`.
 *
 * A binding **is** a `foldkit-remote` `EntityDescriptor`: `entity(name, table)`
 * derives the Entity's fields from the table, each declared relation adds a ref
 * field (keeping the foreign-key column too), and each computed adds a number.
 * So one declaration serves `Selection.make` and `source`/`query`, and relation
 * and computed fields are typed.
 */
import { createSelectSchema } from 'drizzle-orm/effect-schema'
import type { BuildSchema } from 'drizzle-orm/effect-schema'
import {
  getTableColumns,
  getTableName,
  type AnyColumn,
  type SQL,
  type Table as DrizzleTable,
} from 'drizzle-orm'
import { Entity, type EntityDescriptor, type EntityRef } from 'foldkit-remote'
import { Effect, type Option, Schema } from 'effect'
import type { AnyQuery, AuthorizedBy, EntityIdentity, Invariant } from 'foldkit-entity'
import type { RemoteServerError } from 'foldkit-remote-server'
import type { OrderTerm } from './cursor.js'
import { holdsLinkPair } from './linkPair.js'
import { operatorsFrom, type BindingOperators } from './operators.js'

/** The Effect select schema Drizzle derives for a table. */
type SelectSchema<Table extends DrizzleTable> = BuildSchema<
  'select',
  Table['_']['columns'],
  undefined
>

type SelectFields<Table extends DrizzleTable> =
  SelectSchema<Table> extends Schema.Struct<infer F> ? F : Schema.Struct.Fields

/** The foreign key lives on the owning table. */
export interface OneRelation<Target extends AnyEntityBinding, Nullable extends boolean = false> {
  readonly kind: 'one'
  readonly entity: Target
  readonly field: AnyColumn
  /** Whether the foreign key may be null; the ref field is then nullable too. */
  readonly nullable: Nullable
}

/** The foreign key lives on the target table. */
export interface ManyRelation<Target extends AnyEntityBinding> {
  readonly kind: 'many'
  readonly entity: Target
  readonly foreignKey: AnyColumn
  readonly localKey: AnyColumn
  /** Natural order of the loaded refs; defaults to the target id. */
  readonly orderBy?: readonly OrderTerm[] | undefined
  /** Appended to the child query, e.g. to exclude soft-deleted rows. */
  readonly where?: SQL | undefined
  /**
   * The owner sees one of these, not a list: the inverse side of a one-to-one,
   * whose foreign key is unique. It reads as a ref, or `null` when no row points
   * back, and cannot be windowed or counted.
   */
  readonly single?: boolean | undefined
}

/** Joined through a table: `localColumn` references the owner's `id`. */
export interface ManyToManyRelation<Target extends AnyEntityBinding> {
  readonly kind: 'manyToMany'
  readonly entity: Target
  readonly through: DrizzleTable
  readonly localColumn: AnyColumn
  readonly foreignColumn: AnyColumn
  /** Natural order of the loaded refs; defaults to the target id. */
  readonly orderBy?: readonly OrderTerm[] | undefined
  /** Appended to the joined query; may reference the target table. */
  readonly where?: SQL | undefined
}

export type RelationBinding = OneRelation<any, any> | ManyRelation<any> | ManyToManyRelation<any>

/**
 * The keys of `Relations` that hold a collection: what a computed count may
 * name. Relations typed only as a record of any key say nothing, so any name
 * passes and `entity()` checks it when the binding is made.
 */
type CollectionKeys<Relations extends Record<string, RelationBinding>> =
  string extends keyof Relations
    ? string
    : {
        [K in keyof Relations]: Relations[K] extends ManyRelation<any> | ManyToManyRelation<any>
          ? K
          : never
      }[keyof Relations] &
        string

/** The Entity field a relation contributes: a ref, or an array of refs. */
type RelationField<Relation> =
  Relation extends OneRelation<infer Target, infer Nullable>
    ? true extends Nullable
      ? Schema.Codec<EntityRef<Target['name'], Target['fields']> | null, string | null>
      : Schema.Codec<EntityRef<Target['name'], Target['fields']>, string>
    : Relation extends ManyRelation<infer Target> | ManyToManyRelation<infer Target>
      ? Schema.Codec<
          ReadonlyArray<EntityRef<Target['name'], Target['fields']>>,
          ReadonlyArray<string>
        >
      : never

type RelationFields<Relations extends Record<string, RelationBinding>> = {
  readonly [Field in keyof Relations]: RelationField<Relations[Field]>
}

type ComputedFields<Computed extends Record<string, ComputedConfig>> = {
  readonly [Field in keyof Computed]: Schema.Codec<number, number>
}

/** An aggregate over a collection relation, attached to each owning row. */
export interface ComputedConfig<Relation extends string = string> {
  /** The collection relation whose target rows are counted. */
  readonly relation: Relation
  /**
   * The rows counted, in place of a relation of the owner: what `bind` reads
   * a `Derived.count` as, the pointing table by its foreign key. `relation`
   * then only names it.
   */
  readonly over?: ManyRelation<AnyEntityBinding> | undefined
  /**
   * What makes it a `Derived.exists`: the column of the counted rows that
   * points at the reader, and the Entity it points at. The member is then the
   * id of a counted row whose column holds the source's `viewer`, or null.
   */
  readonly viewer?: { readonly column: AnyColumn; readonly entity: string } | undefined
  /** An optional filter on the counted rows. */
  readonly where?: SQL | undefined
}

export interface EntityBinding<
  Name extends string,
  Table extends DrizzleTable,
  F extends Schema.Struct.Fields = Schema.Struct.Fields,
  Relations extends Record<string, RelationBinding> = Record<string, RelationBinding>,
> extends EntityDescriptor<Name, F> {
  readonly table: Table
  readonly columns: Readonly<Record<string, AnyColumn>>
  /**
   * The Schemas the author gave (`fields`, or the bound Entity's own), by
   * field: what a write's Entity must agree with, the same Schema and no copy.
   * None where `fields` was read from the table's columns, which is a reading
   * of each column and no rule of its field.
   */
  readonly given: Readonly<Record<string, Schema.Top>>
  readonly relations: Relations
  readonly computed: Readonly<Record<string, ComputedConfig>>
  /**
   * Which rows a principal may see at all; `undefined` for every row. It is on
   * the binding because a table is read four ways (by id, as the children of a
   * relation, as the target of a ref, through a query) and a rule on one of them
   * would leave three open. A row it hides is, to that principal, not there.
   */
  readonly visible?: Visible | undefined
  /**
   * What every row must hold, from the bound Entity (`Entity.invariant`): a
   * writer judges the row it would leave against each. None for a binding made
   * from a table alone (`entity`).
   */
  readonly invariants: ReadonlyArray<Invariant>
  /**
   * How its expressions' primitive operators run: in SQL (queries, `when`,
   * invariants, Read rules) and in memory (a predicate decided from the input
   * alone, a write's miss explained, an insert judged). Both kernels unless
   * given (`bind(…, { operators })`).
   */
  readonly operators: BindingOperators
  /**
   * The binding of each Entity bound beside this one, by identity: what a
   * body's path or exists reaches. `bind` sets it; a binding made with
   * `entity` reaches nothing.
   */
  readonly reach?: ((owner: EntityIdentity<string>) => Option.Option<AnyEntityBinding>) | undefined
  /**
   * Every Entity bound to a table, this one among them: whose rules its rows are
   * read under, and whose members its columns are. `bind` sets it; a binding made
   * with `entity` knows only itself and its relations' targets.
   */
  readonly boundTo?: ((table: DrizzleTable) => ReadonlyArray<AnyEntityBinding>) | undefined
  /**
   * The relations of Entities bound beside this one that a delete of its row
   * cascades through (`Relation.one(…, { onDelete: 'cascade' })`): what the
   * writer removes with the row. `bind` sets it; a binding made with `entity`
   * cascades into nothing.
   */
  readonly cascades?: ReadonlyArray<CascadeEdge> | undefined
  /**
   * The relations of Entities bound beside this one that refuse a delete of a
   * row they point at (`Relation.one(…, { onDelete: 'restrict' })`), but for a
   * row's link to itself. `bind` sets it; a binding made with `entity` restricts nothing.
   */
  readonly restricts?: ReadonlyArray<PointerEdge> | undefined
  /**
   * The relations of Entities bound beside this one whose link a delete of the
   * row they point at clears (`Relation.one(…, { optional: true, onDelete:
   * 'setNull' })`). `bind` sets it; a binding made with `entity` clears nothing.
   */
  readonly clears?: ReadonlyArray<PointerEdge> | undefined
  /**
   * The keys of this Entity's own `one` relations declared `onDelete`, whose
   * links the writer refuses to point at a row that is not there. `bind` sets
   * it; a binding made with `entity` knows no `onDelete`, so its writer does
   * not say it checks a link (`EntityWriter.checksTargets`).
   */
  readonly guards?: ReadonlyArray<string> | undefined
  /** The keys of this Entity's own `one` relations whose table declares a foreign key on their column. `bind` sets it. */
  readonly keyed?: ReadonlyArray<string> | undefined
}

/**
 * One relation pointing at a row that a delete of it restricts or clears: its
 * Entity and key, for what a refusal names, and where its link is stored.
 */
export interface PointerEdge {
  readonly entity: string
  readonly relation: string
  readonly owner: AnyEntityBinding
  readonly column: AnyColumn
  /** Whose rule lets a delete clear the link: the row's own, or the row's it points at. None where it restricts. */
  readonly authorizedBy: Option.Option<AuthorizedBy>
}

/** One relation a delete cascades through: the pointing binding, and the column its link is on. */
export interface CascadeEdge {
  /** `Like.post`, for what a refusal names. */
  readonly relation: string
  readonly owner: AnyEntityBinding
  readonly column: AnyColumn
  /** Whose `Delete` rule lets the cascade take a row: its own, or the row's it points at. */
  readonly authorizedBy: AuthorizedBy
}

/**
 * The rows of a table a principal may see, as a condition over that table's
 * columns, or an Effect of one for a rule that must ask something first. It
 * is given its own binding, so a rule built before `bind` can name columns.
 */
export interface Visible {
  (
    principal: unknown,
    self: AnyEntityBinding,
  ): SQL | undefined | Effect.Effect<SQL | undefined, RemoteServerError>
  /**
   * The bodies the rule compiles over `self` once it knows who asks, each by the
   * name it is refused by and with the binding whose rows it is asked of (`self`, or
   * the one an inherited Read is of). `source` and `query` ask whether each compiles,
   * so one that does not is refused where a server starts, not by a request.
   */
  readonly rules?: (self: AnyEntityBinding) => ReadonlyArray<{
    readonly name: string
    readonly body: AnyQuery
    readonly over: AnyEntityBinding
  }>
  /**
   * The rows whose `members`, of this Entity, a principal may read: their own
   * rules, not the row's. A list, a count or an exists found by a link says what
   * the link holds, so it shows only rows this admits (`source`). A rule that
   * leaves it out has none for a member.
   */
  readonly members?: (members: ReadonlyArray<string>) => Visible
}

/**
 * A binding with its derived field map erased. The field map is invariant
 * through `EntityDescriptor.ref`, so a concrete binding is not assignable to
 * `EntityBinding<any, any>`; parameters take this instead. `relations` and
 * `computed` stay typed.
 */
export type AnyEntityBinding = EntityBinding<any, any, any>

// Overloads rather than `Nullable extends boolean = false`: with `nullable`
// omitted, inference widens the parameter to `boolean` instead of taking the
// default, which would make every ref nullable.
interface One {
  <Target extends AnyEntityBinding>(
    entity: Target,
    options: { readonly field: AnyColumn; readonly nullable: true },
  ): OneRelation<Target, true>
  <Target extends AnyEntityBinding>(
    entity: Target,
    options: { readonly field: AnyColumn; readonly nullable?: false | undefined },
  ): OneRelation<Target, false>
}

/** A ref field; with `nullable: true` the ref may be `null`, as the column may. */
export const one: One = <Target extends AnyEntityBinding>(
  entity: Target,
  options: { readonly field: AnyColumn; readonly nullable?: boolean | undefined },
): OneRelation<Target, any> => ({
  kind: 'one',
  entity,
  field: options.field,
  nullable: options.nullable ?? false,
})

export const many = <Target extends AnyEntityBinding>(
  entity: Target,
  options: {
    readonly foreignKey: AnyColumn
    readonly localKey: AnyColumn
    readonly orderBy?: readonly OrderTerm[] | undefined
    readonly where?: SQL | undefined
  },
): ManyRelation<Target> => ({
  kind: 'many',
  entity,
  foreignKey: options.foreignKey,
  localKey: options.localKey,
  ...(options.orderBy === undefined ? {} : { orderBy: options.orderBy }),
  ...(options.where === undefined ? {} : { where: options.where }),
})

export const manyToMany = <Target extends AnyEntityBinding>(
  entity: Target,
  options: {
    readonly through: DrizzleTable
    readonly localColumn: AnyColumn
    readonly foreignColumn: AnyColumn
    readonly orderBy?: readonly OrderTerm[] | undefined
    readonly where?: SQL | undefined
    /**
     * No two rows of `through` link the same pair, though the table declares no
     * primary key and no unique index over the two columns: vouch for it.
     */
    readonly assumeUnique?: true | undefined
  },
): ManyToManyRelation<Target> => {
  holdsLinkPair(`a relation to "${entity.name}"`, options)
  return {
    kind: 'manyToMany',
    entity,
    through: options.through,
    localColumn: options.localColumn,
    foreignColumn: options.foreignColumn,
    ...(options.orderBy === undefined ? {} : { orderBy: options.orderBy }),
    ...(options.where === undefined ? {} : { where: options.where }),
  }
}

/** Refuses a table named as this package names one it opens in a subquery (`opened`), which would hide it there. */
export const checkTableName = (table: DrizzleTable): void => {
  if (/^foldkit_\d+$/i.test(getTableName(table)))
    throw new Error(
      `[foldkit-remote-drizzle] a table may not be named "${getTableName(table)}": the SQL written here names its own tables foldkit_1, foldkit_2 and on; rename yours in the database and where it is declared`,
    )
}

export const entity = <
  const Name extends string,
  Table extends DrizzleTable,
  const Relations extends Record<string, RelationBinding> = {},
  const Computed extends Record<string, ComputedConfig<CollectionKeys<Relations>>> = {},
  F extends Schema.Struct.Fields = SelectFields<Table>,
>(
  name: Name,
  table: Table,
  options?: {
    readonly fields?: F | undefined
    readonly relations?: Relations | undefined
    readonly computed?: Computed | undefined
    /** Which rows a principal may see at all. See `EntityBinding.visible`. */
    readonly visible?: Visible | undefined
    /** How primitive operators run. See `EntityBinding.operators`. */
    readonly operators?: Partial<BindingOperators> | undefined
  },
): EntityBinding<
  Name,
  Table,
  F & RelationFields<Relations> & ComputedFields<Computed>,
  Relations
> => {
  checkTableName(table)
  // Field names arrive from the client, so the lookup maps have no prototype:
  // a plain object would resolve `__proto__`/`constructor` to inherited members
  // and misread them as a column or relation.
  const columns = Object.assign(
    Object.create(null) as Record<string, AnyColumn>,
    getTableColumns(table),
  )
  const relations = Object.assign(Object.create(null) as Relations, options?.relations ?? {})
  const baseFields = (options?.fields ?? createSelectSchema(table).fields) as Record<
    string,
    Schema.Schema<unknown>
  >

  for (const [field, relation] of Object.entries(relations)) {
    // A relation field would overwrite a same-named field in the schema, and
    // `selectColumns` would read a same-named column instead of the relation.
    // A collision is silently wrong either way, so refuse it up front.
    if (Object.hasOwn(baseFields, field)) {
      throw new Error(
        `[foldkit-remote-drizzle] relation "${field}" on entity "${name}" collides with a field of the same name`,
      )
    }
    // A null foreign key has no ref, so the client must decode a null. Without
    // the flag the derived field is non-nullable and would reject it silently.
    if (relation.kind === 'one' && relation.field.notNull === false && relation.nullable !== true) {
      throw new Error(
        `[foldkit-remote-drizzle] relation "${field}" on entity "${name}" points at a nullable column; pass { nullable: true }`,
      )
    }
  }
  const computed = Object.assign(
    Object.create(null) as Record<string, ComputedConfig>,
    options?.computed ?? {},
  )
  for (const [field, config] of Object.entries(computed)) {
    if (Object.hasOwn(baseFields, field) || relations[field] !== undefined) {
      throw new Error(
        `[foldkit-remote-drizzle] computed field "${field}" on entity "${name}" collides with a field or relation`,
      )
    }
    const relation = relations[config.relation]
    if (relation === undefined || relation.kind === 'one') {
      throw new Error(
        `[foldkit-remote-drizzle] computed field "${field}" on entity "${name}" needs a collection relation named "${config.relation}"`,
      )
    }
  }

  const fields: Record<string, Schema.Schema<unknown>> = { ...baseFields }
  for (const [field, relation] of Object.entries(relations)) {
    const target = relation.entity
    if (relation.kind === 'one') {
      const ref = Entity.ref(target) as Schema.Schema<unknown>
      fields[field] = relation.nullable === true ? Schema.NullOr(ref) : ref
    } else {
      fields[field] = Schema.Array(Entity.ref(target) as Schema.Schema<unknown>)
    }
  }
  for (const field of Object.keys(computed)) {
    fields[field] = Schema.Number
  }

  const descriptor = Entity.make(
    name,
    Schema.Struct(fields) as unknown as Schema.Struct<
      Schema.Struct.Fields & { readonly id: Schema.Schema<unknown> }
    >,
  )
  return {
    ...descriptor,
    table,
    columns,
    relations,
    computed,
    given: { ...options?.fields },
    invariants: [],
    operators: operatorsFrom(options?.operators),
    ...(options?.visible === undefined ? {} : { visible: options.visible }),
  } as unknown as EntityBinding<
    Name,
    Table,
    F & RelationFields<Relations> & ComputedFields<Computed>,
    Relations
  >
}
