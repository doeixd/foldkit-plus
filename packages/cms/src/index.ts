/**
 * `foldkit-cms` — what a CMS adds to a domain that is already declared: audience
 * (who may see it), time (drafts, revisions, a schedule), and address (a slug).
 *
 * A draft is an unsent form, kept beside the content row and never in it. The
 * row holds what is published; publishing is the application's own mutation,
 * run with the draft's value. This package is the declarations and the pure
 * rules. It reads no database and owns no state; `foldkit-cms-drizzle` is the
 * server, and lists and forms draw through `foldkit-crud`'s views.
 */
import { Schema } from 'effect'
import {
  Collation,
  Entity,
  Relation,
  Derived,
  type AnyEntity,
  type EntityField,
  type EntityInput,
  type Reads,
  type Predicate,
  Expr,
  Order,
  SchemaShape,
} from 'foldkit-entity'
import { Metadata } from 'foldkit-metadata'
import { Mutation, Query, type MutationDescriptor, type OptimisticOperation } from 'foldkit-remote'
import {
  Conflict,
  Transitions,
  offers,
  rules,
  state,
  type Facts,
  type State,
  type Transition,
} from './lifecycle.js'
import { editorView, makeEditor } from './editor.js'
import { historyCard, moreCard, revisionsOf, stateBadge, stateIs } from './views.js'
import { addressFree } from './slug.js'
import { Display } from 'foldkit-crud'
import { Kinds, stateAttribute } from './kinds.js'

export type {
  Change,
  Conflict,
  Facts,
  Schedule,
  State,
  StateTag,
  Transition,
  TransitionRule,
} from './lifecycle.js'

/** The members of an Entity that play a part a CMS knows: by key. */
export interface RoleKeys<E extends AnyEntity> {
  /** What an entry is called in a list. A text field. */
  readonly label?: TextKey<E>
  /** The address a visitor reaches it by. A text field, unique in its table. */
  readonly slug?: TextKey<E>
  /**
   * Present means a visitor may see the row. A field that admits `null`. Without
   * it a content type cannot be unpublished, and every row is visible.
   */
  readonly published?: NullableKey<E>
}

type TextKey<E extends AnyEntity> = {
  [K in keyof E['fields']]: [E['fields'][K]['schema']['Type']] extends [string] ? K : never
}[keyof E['fields']] &
  string

type NullableKey<E extends AnyEntity> = {
  [K in keyof E['fields']]: null extends E['fields'][K]['schema']['Type'] ? K : never
}[keyof E['fields']] &
  string

/** The roles of an Entity, as its Fields. */
export interface Roles {
  readonly label: EntityField<string, string, Schema.Constraint> | undefined
  readonly slug: EntityField<string, string, Schema.Constraint> | undefined
  readonly published: EntityField<string, string, Schema.Constraint> | undefined
}

const rolesKey = Metadata.key<Readonly<Record<string, string>>>('foldkit-cms/roles', {
  // Later roles add to earlier ones, and win where they name the same part.
  merge: roles => [Object.assign({}, ...roles) as Readonly<Record<string, string>>],
  summarize: roles => Object.keys(roles).join(','),
})

const fail = (message: string): never => {
  throw new Error(`foldkit-cms: ${message}`)
}

/** An entry's id. Branded, so an entry is not opened with a post's id. */
export const EntryId = Schema.String.pipe(Schema.brand('CmsEntryId'))
export type EntryId = typeof EntryId.Type

const StateSchema = Schema.Struct({
  _tag: Schema.Literals(['New', 'Published', 'Changed', 'Unpublished', 'Archived']),
  schedule: Schema.NullOr(
    Schema.Struct({
      at: Schema.String,
      overdue: Schema.Boolean,
      error: Schema.NullOr(Schema.String),
    }),
  ),
}).annotate({ title: 'State' })

// A piece of content from its first keystroke to its archive: the thing an author
// works on. It exists before the content row does, and after the row is hidden.
const Entry = Entity.define(
  'CmsEntry',
  Schema.Struct({
    id: EntryId,
    /** The content type's name: `Cms.content('posts', ...)`. */
    type: Schema.String,
    /** The content row's id, once there is one. */
    targetId: Schema.NullOr(Schema.String),
    label: Schema.String.annotate({ title: 'Title' }),
    createdAt: Schema.String,
    archivedAt: Schema.NullOr(Schema.String),
    /** The number of the latest published revision. */
    revision: Schema.NullOr(Schema.Number),
    /**
     * Another with every operation done to the entry, its draft included: a random
     * text the server makes, to be compared and never ordered (`changedAt` says
     * when). It never comes back, also not for an entry made anew under an id that
     * was discarded. An operation names the one its author was shown (`Cms.Operations`).
     */
    version: Schema.String,
  }),
).pipe(
  // Derived by the server, with its clock, so a list can show and filter by it;
  // `may` is what the principal reading it may do now, by the server's `allow`.
  Entity.derived({
    state: Derived.make(StateSchema),
    may: Derived.make(Schema.Array(Transitions)),
  }),
  // How a list or a detail shows them, with nothing said where it is declared.
  Entity.annotateMembers({
    // An entry's id is how it is opened, not something to read in a list.
    id: Display.of(Display.hidden()),
    state: Display.of(Kinds.Display.State.of({})),
    // An ISO-8601 instant, so code-point order is time order: said, so a
    // client places a created or renamed entry in a list as the server does.
    createdAt: Metadata.combine([
      Display.of(Kinds.Display.Moment.of({})),
      Collation.of(Collation.binary),
    ]),
    archivedAt: Display.of(Kinds.Display.Moment.of({})),
    // For the operations, not something to read in a list.
    version: Display.of(Display.hidden()),
  }),
)

// The entry's one working copy: what an author has entered and not published.
const Draft = Entity.define(
  'CmsDraft',
  Schema.Struct({
    /** The entry's id: an entry has at most one draft. */
    id: EntryId,
    /** The keys of the form's value that decode, as the operation's input encodes them. */
    values: Schema.Unknown,
    /** The form's whole Model, encoded: what resumes unfinished work. */
    model: Schema.Unknown,
    /** Which form made it, and at which version, so a Model is only resumed by the form that wrote it. */
    form: Schema.String,
    updatedAt: Schema.String,
    updatedBy: Schema.NullOr(Schema.String),
    scheduledFor: Schema.NullOr(Schema.String),
    scheduleError: Schema.NullOr(Schema.String),
  }),
)

// A published value, kept. Append-only.
const Revision = Entity.define(
  'CmsRevision',
  Schema.Struct({
    id: Schema.String,
    n: Schema.Number.annotate({ title: 'Revision' }),
    values: Schema.Unknown,
    publishedAt: Schema.String.annotate({ title: 'Published' }),
    publishedBy: Schema.NullOr(Schema.String),
  }),
).pipe(Entity.annotateMembers({ publishedAt: Display.of(Kinds.Display.Moment.of({})) }))

const Entities = Entity.relate(
  { Entry, Draft, Revision },
  {
    Entry: {
      draft: Relation.one(Draft, { optional: true }),
      revisions: Relation.many(Revision),
    },
  },
)

/**
 * One key of the content's form, and why: a taken address, named by the content
 * type's slug key, so the key is any string here.
 */
const RefusedField = Schema.TaggedStruct('Field', { key: Schema.String, reason: Schema.String })

/** The values a server refuses an operation with, for `RemoteServer.refuse`. */
const refusal = {
  /** One key of the content's form, and why, as text a form shows beside it. */
  field: (key: string, reason: string) => RefusedField.make({ key, reason }),
  conflict: (since: Omit<Conflict, '_tag'>) => Conflict.make(since),
}

/**
 * The entry, and the `version` of it the author was shown when they asked. The
 * server does what was asked of that version or refuses it with a `Conflict`, so
 * nobody publishes, archives or discards what they did not see.
 */
const shown = { entry: EntryId, version: Schema.String }
/** The version an operation left the entry at: what this author's next one names. */
const left = { version: Schema.String }

/**
 * What an author may ask, as Remote mutations. They are the same for every
 * content type; the entry says which type it is. The server runs each after
 * asking the application's `allow`. Each answers with the version it left the
 * entry at (`Data.output`), so an author's next operation names their own last.
 */
const Operations = {
  /**
   * Saves the working copy, valid or not. The first save of an id nobody has
   * makes the entry, so a client names something new itself (`Cms.newEntryId`) and
   * need not wait to be told what it is called: its `version` is `null`.
   */
  SaveDraft: Mutation.make('CmsSaveDraft', {
    Input: {
      entry: EntryId,
      version: Schema.NullOr(Schema.String),
      type: Schema.String,
      label: Schema.String,
      values: Schema.Unknown,
      model: Schema.Unknown,
      form: Schema.String,
    },
    Output: { entry: EntryId, ...left },
    Refusal: Conflict,
  }),
  /** Its version is `null` where nothing is left: an entry never published goes with its draft. */
  DiscardDraft: Mutation.make('CmsDiscardDraft', {
    Input: shown,
    Output: { version: Schema.NullOr(Schema.String) },
    Refusal: Conflict,
  }),
  /** Publishes the saved draft through the content type's own mutation. */
  Publish: Mutation.make('CmsPublish', {
    Input: shown,
    Output: { entry: EntryId, targetId: Schema.String, revision: Schema.Number, ...left },
    Refusal: Schema.Union([RefusedField, Conflict]),
  }),
  Unpublish: Mutation.make('CmsUnpublish', { Input: shown, Output: left, Refusal: Conflict }),
  Schedule: Mutation.make('CmsSchedule', {
    Input: { ...shown, at: Schema.String },
    Output: left,
    Refusal: Conflict,
  }),
  Unschedule: Mutation.make('CmsUnschedule', { Input: shown, Output: left, Refusal: Conflict }),
  Archive: Mutation.make('CmsArchive', { Input: shown, Output: left, Refusal: Conflict }),
  Unarchive: Mutation.make('CmsUnarchive', { Input: shown, Output: left, Refusal: Conflict }),
  /** Makes a revision's value the working copy. It publishes nothing. */
  Restore: Mutation.make('CmsRestore', {
    Input: { ...shown, revision: Schema.Number },
    Output: left,
    Refusal: Conflict,
  }),
}

/**
 * The worklist: a content type's entries, archived or not, narrowed by a
 * search. Declared by what it means, so the server compiles it rather than
 * being told the same three questions again in SQL.
 *
 * Both of the conditions an author changes are asked without a branch, because
 * a body is built once and its inputs are placeholders. "Archived or not" is
 * *is-archived equals what you asked for*; "search or everything" is *the label
 * contains what you asked for*, and containing the empty string is everything.
 * `label` is not nullable, which is what makes the second of those exactly no
 * filter when the box is empty.
 */
const Entries = Query.define(
  'CmsEntries',
  { type: Schema.String, search: Schema.String, archived: Schema.Boolean },
  ({ input }) =>
    Query.from(Entities.Entry).pipe(
      Query.where(
        Expr.eq(Entities.Entry.fields.type, input.type),
        Expr.eq(Expr.isNotNull(Entities.Entry.fields.archivedAt), input.archived),
        Expr.contains(Entities.Entry.fields.label, input.search),
      ),
      Query.orderBy(Order.desc(Entities.Entry.fields.createdAt)),
    ),
)

/** A form as a content type needs it: what it was made from, and what it edits. */
interface ContentForm<E extends AnyEntity, Value> {
  readonly name: string
  readonly input: EntityInput<E, any, any>
  readonly bundle: { readonly Model: Schema.Codec<any, unknown> }
  readonly initial: unknown
  readonly engine: { readonly value: (model: any) => Value | undefined }
}

/**
 * What a reader of a type of content needs: its name, its Entity and the roles. A `Content` is one, so a
 * public site can ask for the content by address without importing the form that authors it.
 */
export interface ContentReader<Name extends string, E extends AnyEntity> {
  readonly name: Name
  readonly entity: E
  readonly roles: Roles
}

/** How a type of content is authored: the application's facts, beside the Entity's roles. */
export interface Content<
  Name extends string,
  E extends AnyEntity,
  Value,
  TargetId extends string,
  F extends ContentForm<E, Value> = ContentForm<E, Value>,
> {
  readonly name: Name
  readonly entity: E
  /** The form as it was given, so an editor of this content is typed by it. */
  readonly form: F
  readonly publish: {
    /** Makes the row, the first time. Its input is the form's value; its output names the row. */
    readonly create: MutationDescriptor<string, Value, { readonly id: TargetId }>
    /** Changes the row, every time after. Its input is the form's value and the row's id. */
    readonly update: MutationDescriptor<string, Value & { readonly id: TargetId }, any>
  }
  readonly roles: Roles
  readonly words: { readonly one: string; readonly many: string }
  /**
   * How a value of the form would look in the store: the operations an optimistic
   * publish of it would show. Declared, an author can preview what they have
   * entered in the application's own views; not declared, there is no preview.
   * `id` is the row's, or the entry's while there is no row yet.
   */
  readonly preview?:
    | ((value: Partial<Value>, id: string) => ReadonlyArray<OptimisticOperation>)
    | undefined
}

const editor = makeEditor({ Entities, Operations })

/**
 * Whether a row is published: its published role holds a value. One operator,
 * so a query, a guard and an invariant that ask it name the same question.
 */
const publishedOperator = Expr.operator('cms.published', {
  input: [Schema.Unknown],
  output: Schema.Boolean,
  description: 'Whether a row is published: its published role holds a value.',
  definedAs: publishedAt => Expr.isNotNull(publishedAt),
})

export const Cms = {
  /**
   * A pipe step naming the members of an Entity that play a CMS part. It is
   * metadata: the Entity is the same Entity, and anything may read it with
   * `Cms.rolesOf`. A member that cannot play the part is refused here.
   */
  roles:
    <E extends AnyEntity>(roles: RoleKeys<NoInfer<E>>) =>
    (entity: E): E => {
      const given = roles as Readonly<Record<string, string | undefined>>
      const fields: Readonly<Record<string, EntityField<string, string, Schema.Constraint>>> =
        entity.fields
      for (const [role, key] of Object.entries(given)) {
        if (key === undefined) continue
        const field =
          fields[key] ??
          fail(`"${key}" is not a field of ${entity.name}, so it cannot be its ${role}`)
        const type = Schema.toType(field.schema as Schema.Top)
        if (role === 'published') {
          if (!Schema.is(type as Schema.Codec<unknown>)(null))
            fail(`"${key}" of ${entity.name} admits no null, so it cannot say a row is unpublished`)
        } else if (!SchemaShape.isText(type.ast)) {
          fail(`"${key}" of ${entity.name} is not text, so it cannot be its ${role}`)
        }
      }
      const named = Object.fromEntries(
        Object.entries(given).filter((entry): entry is [string, string] => entry[1] !== undefined),
      )
      return entity.pipe(Entity.annotate(rolesKey.of(named))) as E
    },

  /** The roles an Entity was given, as its Fields. A part nobody named is `undefined`. */
  rolesOf: (entity: AnyEntity): Roles => {
    const [named = {}] = rolesKey.get(entity.metadata)
    const fields: Readonly<Record<string, EntityField<string, string, Schema.Constraint>>> =
      entity.fields
    const field = (role: string) => (named[role] === undefined ? undefined : fields[named[role]])
    return { label: field('label'), slug: field('slug'), published: field('published') }
  },

  /**
   * Whether a row of `entity` is published: `cms.published` over the field its
   * `published` role names. Present means a visitor may see the row, so this is
   * the predicate a public query and a visitor's Read rule both ask. An Entity
   * with no published role is refused: every row of it is visible already.
   *
   * ```ts
   * Query.from(Post).pipe(Query.where(Cms.published(Post)))
   * guard.row(Post, () => Cms.published(Post))
   * ```
   */
  published: <E extends AnyEntity>(entity: E): Predicate & Reads<E['name']> => {
    const field = Cms.rolesOf(entity).published
    if (field === undefined) {
      throw new Error(
        `[foldkit-cms] Cms.published: ${entity.name} names no published role, so every row is visible`,
      )
    }
    return publishedOperator(field) as Predicate & Reads<E['name']>
  },

  /**
   * A type of content: the Entity it is, the form that edits it, the operations
   * that publish it, and what it is called. The form is an ordinary form; the
   * operations are the application's own. It adds no fields and generates nothing.
   */
  content: <
    const Name extends string,
    E extends AnyEntity,
    Value,
    TargetId extends string = string,
    F extends ContentForm<NoInfer<E>, Value> = ContentForm<NoInfer<E>, Value>,
  >(
    name: Name,
    config: {
      readonly entity: E
      readonly form: F & ContentForm<NoInfer<E>, Value>
      readonly publish: Content<Name, E, NoInfer<Value>, TargetId>['publish']
      readonly words: { readonly one: string; readonly many: string }
      readonly preview?: Content<Name, E, NoInfer<Value>, TargetId>['preview']
    },
  ): Content<Name, E, Value, TargetId, F> => {
    if (!Entity.same(config.form.input.entity, config.entity))
      fail(
        `content "${name}" is of ${config.entity.name}, but its form edits ${config.form.input.entity.name}`,
      )
    return Object.freeze({ name, ...config, roles: Cms.rolesOf(config.entity) })
  },

  /** An id for something new, made where it is written: the first save of it makes the entry. */
  newEntryId: (): EntryId => globalThis.crypto.randomUUID() as EntryId,
  /** `Entry`, `Draft` and `Revision`: register them with Remote beside the application's own. */
  Entities,
  /** The operations, to register with Remote's `mutations`. */
  Operations,
  operations: Object.values(Operations),
  /**
   * What a server refuses an operation with: `refusal.conflict({ change, by, at })`
   * for an entry changed since the version it names, and of a publish
   * `refusal.field(key, reason)` for one key of the content's form. An editor
   * reads them with `Data.refusal`.
   */
  refusal,
  /** What each transition needs of an entry, what it changes, and how it is said done. */
  rules,
  /** The worklist query, to register with Remote's `queries` and list with `Crud.list`. */
  Entries,
  /**
   * The query that finds a piece of content by its address: `<name>BySlug`, a
   * connection of one or none. It throws for a content type with no `slug` role:
   * a capability is declared, never implied.
   */
  bySlug: <Name extends string, E extends AnyEntity>(content: ContentReader<Name, E>) => {
    const address = content.roles.slug
    if (address === undefined) {
      return fail(`content "${content.name}" has no slug role, so nothing is found by slug`)
    }
    const entity = content.entity as AnyEntity
    // Declared by what it means, so a server compiles the body instead of being
    // told the same `where` again in its own dialect. Ordered by id: one row is
    // expected, and a connection still pages on something stable.
    return Query.define(
      `${content.name}BySlug` as `${Name}BySlug`,
      { slug: Schema.String },
      ({ input }) =>
        Query.from(entity).pipe(
          Query.where(Expr.eq(address, input.slug)),
          Query.orderBy(Order.asc(entity.fields.id!)),
        ),
    ) as ReturnType<typeof Query.make<`${Name}BySlug`, { slug: typeof Schema.String }, E>>
  },
  /**
   * A form check that asks, while the author types, whether an address is already
   * used: `checks: { slug: Cms.addressFree('posts') }`. Named by the content type,
   * so a form can be made with it before the content type exists. It needs that
   * type's `bySlug` query registered, which `CmsServer` does for a content type
   * with a slug role.
   */
  addressFree,

  /**
   * The displays a CMS adds, and a renderer for each: `Cms.Display.State` and
   * `Cms.Display.Moment` for a list's columns, `Cms.displayRenderers()` to spread
   * beside the mixins' own. A slug and a moment are `foldkit-form-recipes`'
   * `FieldRecipes.slug` and `FieldRecipes.dateTime`.
   */
  ...Kinds,

  /**
   * The authoring editor of a content type: its form, the entry, and the draft
   * that keeps what the author has entered. Saving is automatic and is not
   * publishing; publishing submits the form.
   */
  editor,
  /** A form's Submodel view as its editor's, for `Bundle.withView`. */
  editorView,

  /**
   * The entry-level views every studio draws, on its own slot builders: its
   * state badge, its published revisions, what was published, and the rest of
   * what can happen to it. Words for states come from `Cms.Display`, so a
   * studio and its lists say them one way.
   */
  stateBadge,
  /**
   * The attribute every state the CMS draws is written in, `data-cms-state`:
   * a badge's tone rules select on it, `[${Cms.stateAttribute}="Published"]`.
   */
  stateAttribute,
  /** Whether the entry's state is one of the given tags; no state yet is none of them. */
  stateIs,
  revisionsOf,
  historyCard,
  moreCard,

  /** The state of an entry, from what is known of it and a clock. */
  state: (facts: Facts, now: Date): State => state(facts, now),
  /** Every transition an author may ask, in order: what `allow` is asked about. */
  transitions: Transitions.literals,
  /** The transitions an entry offers now, before anyone asks who is asking. */
  offers: (
    facts: Facts,
    now: Date,
    content: { readonly roles: Roles },
  ): ReadonlyArray<Transition> =>
    offers(facts, now, { unpublishes: content.roles.published !== undefined }),
}

export type {
  EditorContent,
  EditorMessage,
  EditorDomain,
  EditorForm,
  EditorModel,
  EditorOut,
  EditorStatus,
  EntryOperation,
  Resumed,
} from './editor.js'
export type { DisplayContext, StateWords } from './kinds.js'
export type { HistoryCardSlots, MoreCardSlots, RevisionHistory, RevisionRow } from './views.js'
