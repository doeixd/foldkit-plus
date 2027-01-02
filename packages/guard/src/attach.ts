/**
 * Attaching a guard set's guards to an Entity, per surface and interaction,
 * as metadata only `foldkit-guard` reads. See `guard-DESIGN.md` §3.2.
 */
import { Match, Option, type Schema } from 'effect'
import { Entity, Query, ReadFilter, type AnyEntity } from 'foldkit-entity'
import { Metadata } from 'foldkit-metadata'
import type { PrincipalGuard, RowGuard } from './index.js'

declare const InteractionBrand: unique symbol

/** An interaction the application names, used as a computed key: `[Archive.key]`. */
export type InteractionKey<Name extends string = string> = Name & {
  readonly [InteractionBrand]: Name
}

export interface Interaction<Name extends string> {
  readonly name: Name
  readonly key: InteractionKey<Name>
}

/** The interactions every row has, and the ones a relation member has. */
const builtIn = ['Read', 'Create', 'Update', 'Delete', 'Write', 'Link', 'Unlink'] as const

/** `Interaction.make`: an interaction beyond Read, Create, Update and Delete, such as `Archive`. */
export const makeInteraction = <const Name extends string>(name: Name): Interaction<Name> => {
  if ((builtIn as ReadonlyArray<string>).includes(name)) {
    throw new Error(`[foldkit-guard] Interaction.make: "${name}" is an interaction already`)
  }
  return Object.freeze({ name, key: name as InteractionKey<Name> })
}

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as Interaction from './interactionMembers.js'

/** Every guard of `Rules` must allow, as one guard: `Guards.all(signedIn, isOwner)`. */
export interface All<Rules> {
  readonly _tag: 'All'
  readonly rules: ReadonlyArray<Rules>
}

/** This row's Read is the Read of the row its `one` relation points at. */
export interface Inherit<Relation extends string> {
  readonly _tag: 'Inherit'
  readonly relation: Relation
}

/** What a member hidden by its Read guards reads as instead of its value. */
export interface Redact<A> {
  readonly _tag: 'Redact'
  readonly value: A
}

/** A refused write's sentence, for the application's own users. */
export interface Explain {
  readonly _tag: 'Explain'
  readonly reason: string
}

/**
 * What a refusal looks like. The defaults need no constructor: a row Read
 * answers `NotFound`, a member or relation Read `Omit`, a write `Forbidden`.
 */
export type Deny =
  | { readonly _tag: 'NotFound' }
  | { readonly _tag: 'Omit' }
  | Redact<unknown>
  | { readonly _tag: 'Forbidden' }
  | Explain

/** A surface's guards with a refusal other than its default. */
export interface On<Rules, D extends Deny> {
  readonly _tag: 'On'
  readonly rules: ReadonlyArray<Rules>
  readonly deny: D
}

/** Anything a surface's list may hold, of any guard set. */
export type AnyRule =
  | PrincipalGuard<any, string>
  | RowGuard<any, AnyEntity, string>
  | All<any>
  | Inherit<string>

/**
 * What a surface of the Entity named `Name` accepts from the guard set `Set`:
 * its principal guards, its row guards over that Entity, and conjunctions of
 * both. A row guard over another Entity, or a guard of another set, is refused.
 */
export type RuleFor<User, Set extends string, Name extends string> =
  | PrincipalGuard<User, Set>
  | RowGuard<User, Entity<Name, any, any, any>, Set>
  | All<RuleFor<User, Set, Name>>

type Slot<Rule, D extends Deny> = ReadonlyArray<Rule> | On<Rule, D>

type WriteSlot<Rule> = Slot<Rule, Explain>

type OneRelations<E extends AnyEntity> = {
  [K in keyof E['relations']]: E['relations'][K] extends { readonly cardinality: 'one' } ? K : never
}[keyof E['relations']] &
  string

type MemberKeys<E extends AnyEntity> = (keyof E['fields'] | keyof E['derived']) & string

type TypeOf<E extends AnyEntity, K extends keyof E['members']> = E['members'][K]['schema']['Type']

/** What `Guards.attach` takes for the Entity `E`, every key checked against it. */
export type Attach<User, Set extends string, E extends AnyEntity> = {
  readonly row?: {
    readonly Read?: ReadonlyArray<RuleFor<User, Set, E['name']> | Inherit<OneRelations<E>>>
    readonly Create?: WriteSlot<RuleFor<User, Set, E['name']>>
    readonly Update?: WriteSlot<RuleFor<User, Set, E['name']>>
    readonly Delete?: WriteSlot<RuleFor<User, Set, E['name']>>
    /** The same guards on Create, Update and Delete. */
    readonly Write?: WriteSlot<RuleFor<User, Set, E['name']>>
  }
  /**
   * The row's interactions the application named, by key:
   * `{ [Archive.key]: [G.isAdmin] }`. Apart from `row`, whose `Read` may
   * inherit: a literal with a computed key is typed as an index signature,
   * which `Read`'s rules would have to fit too.
   */
  readonly interactions?: {
    readonly [K: InteractionKey]: WriteSlot<RuleFor<User, Set, E['name']>>
  }
  /** Narrow a field or derived member: a member is reachable only if its row is. */
  readonly members?: {
    readonly [K in MemberKeys<E>]?: {
      readonly Read?: Slot<RuleFor<User, Set, E['name']>, Redact<TypeOf<E, K>>>
      /** When absent, `Update`'s guards govern setting the member on creation too. */
      readonly Create?: WriteSlot<RuleFor<User, Set, E['name']>>
      readonly Update?: WriteSlot<RuleFor<User, Set, E['name']>>
    }
  }
  readonly relations?: {
    readonly [K in keyof E['relations']]?: {
      readonly Read?: ReadonlyArray<RuleFor<User, Set, E['name']>>
      readonly Link?: WriteSlot<RuleFor<User, Set, E['name']>>
      readonly Unlink?: WriteSlot<RuleFor<User, Set, E['name']>>
    }
  }
  /** ANDed with every surface's guards, and never out-voted by them. */
  readonly always?: ReadonlyArray<RuleFor<User, Set, E['name']>>
}

/** One surface's guards as attached: a disjunction, and a refusal if one was chosen. */
export interface Surface {
  readonly rules: ReadonlyArray<AnyRule>
  readonly deny: Option.Option<Deny>
}

type Surfaces = Readonly<Record<string, Surface>>

/** An Entity's guards, every attachment merged. */
export interface Attachment {
  readonly set: string
  readonly unguarded: 'allow' | 'deny'
  readonly row: Surfaces
  readonly members: Readonly<Record<string, Surfaces>>
  readonly relations: Readonly<Record<string, Surfaces>>
  readonly always: ReadonlyArray<AnyRule>
}

/** Which surface a rule is asked about. */
type Target =
  | { readonly _tag: 'Row'; readonly interaction: string }
  | { readonly _tag: 'Member'; readonly member: string; readonly interaction: string }
  | { readonly _tag: 'Relation'; readonly relation: string; readonly interaction: string }

const record = <A>(): Record<string, A> => Object.create(null)

const appendSurface = (into: Record<string, Surface>, interaction: string, added: Surface) => {
  const before = into[interaction]
  into[interaction] =
    before === undefined
      ? added
      : {
          rules: [...before.rules, ...added.rules],
          deny: Option.orElse(added.deny, () => before.deny),
        }
}

const appendSurfaces = (into: Record<string, Surface>, added: Surfaces) => {
  for (const [interaction, surface] of Object.entries(added)) {
    appendSurface(into, interaction, surface)
  }
}

const freezeSurfaces = (surfaces: Record<string, Surfaces>) => {
  for (const key of Object.keys(surfaces)) Object.freeze(surfaces[key])
  return Object.freeze(surfaces)
}

/** Later attachments append to each surface's disjunction and replace its refusal. */
const mergeAttachments = (attachments: ReadonlyArray<Attachment>): Attachment => {
  const row = record<Surface>()
  const members = record<Record<string, Surface>>()
  const relations = record<Record<string, Surface>>()
  const always: Array<AnyRule> = []
  for (const attachment of attachments) {
    appendSurfaces(row, attachment.row)
    for (const [key, surfaces] of Object.entries(attachment.members)) {
      appendSurfaces((members[key] ??= record()), surfaces)
    }
    for (const [key, surfaces] of Object.entries(attachment.relations)) {
      appendSurfaces((relations[key] ??= record()), surfaces)
    }
    always.push(...attachment.always)
  }
  const { set, unguarded } = attachments[0]!
  return Object.freeze({
    set,
    unguarded,
    row: Object.freeze(row),
    members: freezeSurfaces(members),
    relations: freezeSurfaces(relations),
    always: Object.freeze(always),
  })
}

const showRule = (rule: AnyRule): string =>
  Match.valueTags(rule, {
    PrincipalGuard: ({ name }) => name,
    RowGuard: ({ name }) => name,
    All: ({ rules }) => (rules.length === 0 ? 'anyone' : `all(${rules.map(showRule).join(', ')})`),
    Inherit: ({ relation }) => `inherit(${relation})`,
  })

const showDeny = (deny: Deny): string =>
  Match.valueTags(deny, {
    NotFound: () => 'not_found',
    Omit: () => 'omit',
    Redact: ({ value }) => `redact(${JSON.stringify(value)})`,
    Forbidden: () => 'forbidden',
    Explain: ({ reason }) => `explain(${JSON.stringify(reason)})`,
  })

const notFound: Deny = Object.freeze({ _tag: 'NotFound' })
/**
 * Whether somebody decided who may read `member`, everybody (`Guards.anyone`)
 * included: it has a Read entry of its own.
 */
export const readDecided = (attachment: Attachment, member: string): boolean =>
  Option.isSome(surfaceOf(attachment, { _tag: 'Member', member, interaction: 'Read' })) ||
  Option.isSome(surfaceOf(attachment, { _tag: 'Relation', relation: member, interaction: 'Read' }))

const omit: Deny = Object.freeze({ _tag: 'Omit' })
const forbidden: Deny = Object.freeze({ _tag: 'Forbidden' })

/** The refusal a surface takes when none was chosen. */
export const defaultDeny = (target: Target): Deny =>
  target.interaction === 'Read'
    ? Match.valueTags(target, { Row: () => notFound, Member: () => omit, Relation: () => omit })
    : forbidden

/** The guards a surface carries; `none` where it falls to the set's `unguarded`. */
export const surfaceOf = (attachment: Attachment, target: Target): Option.Option<Surface> =>
  Match.valueTags(target, {
    Row: ({ interaction }) => Option.fromUndefinedOr(attachment.row[interaction]),
    Member: ({ member, interaction }) => {
      const surfaces = attachment.members[member]
      if (surfaces === undefined) return Option.none()
      const own = surfaces[interaction]
      // A member a caller may not change is rarely one it may set freely on creation.
      return Option.fromUndefinedOr(
        own === undefined && interaction === 'Create' ? surfaces['Update'] : own,
      )
    },
    Relation: ({ relation, interaction }) =>
      Option.fromUndefinedOr(attachment.relations[relation]?.[interaction]),
  })

/** Whether who may read the rows depends on who is asking: a row Read rule, or `always`. */
/** `Guards.anyone`: a conjunction of nothing, which every principal passes. */
/** The rules, each `all` opened into its parts: every guard they ask. */
export const flattenRules = (rules: ReadonlyArray<AnyRule>): ReadonlyArray<AnyRule> =>
  rules.flatMap(rule =>
    Match.valueTags(rule, {
      PrincipalGuard: () => [rule],
      RowGuard: () => [rule],
      All: ({ rules: parts }) => flattenRules(parts),
      Inherit: () => [rule],
    }),
  )

/** Every rule attached anywhere: on the row, each member and relation, and always. */
export const attachedRules = (attachment: Attachment): ReadonlyArray<AnyRule> =>
  flattenRules([
    ...attachment.always,
    ...[
      attachment.row,
      ...Object.values(attachment.members),
      ...Object.values(attachment.relations),
    ]
      .flatMap(surfaces => Object.values(surfaces))
      .flatMap(surface => surface.rules),
  ])

export const isAnyone = (rule: AnyRule): boolean => rule._tag === 'All' && rule.rules.length === 0

/** Whether a row guard reads another row (a path, a path from the viewer, an exists): one row cannot judge it. */
export const reachesOther = (guard: RowGuard<any, AnyEntity>): boolean =>
  Query.dependencies(guard.query).reaches.length > 0

/**
 * The row guards among the row's rules for `interaction` that read another
 * row, by name, each once. A check over one row read cannot judge one: a
 * handler's (`GuardServer.mutation`), a Sync document's, and a writer's that
 * holds no rule in its statement, each refused where it is made.
 */
export const reachingRules = (
  attachment: Attachment,
  interaction: string,
): ReadonlyArray<string> => [
  ...new Set(reachingGuards(attachment, interaction).map(guard => guard.name)),
]

/** The guards `reachingRules` names. */
export const reachingGuards = (
  attachment: Attachment,
  interaction: string,
): ReadonlyArray<RowGuard<any, AnyEntity>> => [
  ...new Set(
    flattenRules(attachment.row[interaction]?.rules ?? []).flatMap(rule =>
      Match.valueTags(rule, {
        PrincipalGuard: () => [],
        RowGuard: guard => (reachesOther(guard) ? [guard] : []),
        All: () => [],
        Inherit: () => [],
      }),
    ),
  ),
]

/** Whether a surface's rules restrict who passes: not when one of them is `anyone`. */
export const restricts = (surface: Option.Option<Surface>): boolean =>
  Option.exists(surface, ({ rules }) => !rules.some(isAnyone))

export const readRowsRuled = (attachment: Attachment): boolean =>
  restricts(surfaceOf(attachment, { _tag: 'Row', interaction: 'Read' })) ||
  attachment.always.some(rule => !isAnyone(rule))

/** Whether deciding `interaction` of a row takes the row, and not who asks alone. */
export const readsRow = (attachment: Attachment, interaction: string): boolean =>
  [
    ...attachment.always,
    ...Option.match(surfaceOf(attachment, { _tag: 'Row', interaction }), {
      onNone: () => [],
      onSome: ({ rules }) => rules,
    }),
  ].some(rule => membersRead(rule).length > 0)

/** Whether `member`, a field or a relation, has a Read rule of its own. */
export const readRuled = (attachment: Attachment, member: string): boolean =>
  restricts(surfaceOf(attachment, { _tag: 'Member', member, interaction: 'Read' })) ||
  restricts(surfaceOf(attachment, { _tag: 'Relation', relation: member, interaction: 'Read' }))

const key = Metadata.key<Attachment>('foldkit-guard/attachment', {
  merge: attachments => [mergeAttachments(attachments)],
  summarize: attachment =>
    linesOf(attachment)
      .map(([where, rule]) => `${where}: ${rule}`)
      .join('; '),
})

/** The rows of an attachment's matrix: each surface it decides, and how. */
const linesOf = (attachment: Attachment): ReadonlyArray<readonly [string, string]> => {
  const open = attachment.unguarded === 'allow' ? 'open' : 'closed'
  const show = (target: Target) =>
    Option.match(surfaceOf(attachment, target), {
      onNone: () => open,
      onSome: ({ rules, deny }) =>
        // An empty disjunction allows no one.
        `${rules.length === 0 ? 'nobody' : rules.map(showRule).join(' | ')} → ${showDeny(Option.getOrElse(deny, () => defaultDeny(target)))}`,
    })
  const interactions = [
    'Read',
    'Create',
    'Update',
    'Delete',
    ...Object.keys(attachment.row).filter(interaction => !builtIn.includes(interaction as never)),
  ]
  return [
    ...(attachment.always.length > 0
      ? [['always', attachment.always.map(showRule).join(' & ')] as const]
      : []),
    ...interactions.map(interaction => [interaction, show({ _tag: 'Row', interaction })] as const),
    ...Object.keys(attachment.members).flatMap(member =>
      ['Read', 'Create', 'Update'].flatMap(interaction => {
        const target: Target = { _tag: 'Member', member, interaction }
        return Option.isSome(surfaceOf(attachment, target))
          ? [[`${member}.${interaction}`, show(target)] as const]
          : []
      }),
    ),
    ...Object.entries(attachment.relations).flatMap(([relation, surfaces]) =>
      Object.keys(surfaces).map(
        interaction =>
          [
            `${relation}.${interaction}`,
            show({ _tag: 'Relation', relation, interaction }),
          ] as const,
      ),
    ),
  ]
}

const isOn = (slot: ReadonlyArray<AnyRule> | On<AnyRule, Deny>): slot is On<AnyRule, Deny> =>
  !Array.isArray(slot)

const surfaceFrom = (slot: ReadonlyArray<AnyRule> | On<AnyRule, Deny>): Surface =>
  isOn(slot)
    ? { rules: slot.rules, deny: Option.some(slot.deny) }
    : { rules: Object.freeze([...slot]), deny: Option.none() }

/**
 * The row surfaces a rule that reads another row may sit on: Read, compiled
 * to SQL, and Update and Delete, judged in the write's own statement. Every
 * other is judged over one row in memory.
 */
const reachingSurfaces = new Set(['Read', 'Update', 'Delete'])

/**
 * Throws for a row guard over another Entity that shares the target's name,
 * and, where the surface is judged over one row in memory, for one that reads
 * another row.
 */
const checkRules = (
  set: string,
  entity: AnyEntity,
  where: string,
  rules: ReadonlyArray<AnyRule>,
): void => {
  for (const rule of rules) {
    Match.valueTags(rule, {
      PrincipalGuard: () => {},
      RowGuard: guard => {
        if (!Entity.same(guard.entity, entity)) {
          throw new Error(
            `[foldkit-guard] ${set}.attach: ${where} names ${guard.name}, a guard over another Entity named ${entity.name}`,
          )
        }
        if (!reachingSurfaces.has(where) && reachesOther(guard)) {
          throw new Error(
            `[foldkit-guard] ${set}.attach: ${where} names ${guard.name}, which reads another row (a path or an exists); only a row's Read rule may (judged in SQL), and its Update and Delete rules (judged in the write's statement), so name those rather than Write`,
          )
        }
      },
      All: ({ rules }) => checkRules(set, entity, where, rules),
      Inherit: () => {},
    })
  }
}

const surfacesFrom = (
  set: string,
  entity: AnyEntity,
  where: string,
  slots: Readonly<Record<string, ReadonlyArray<AnyRule> | On<AnyRule, Deny> | undefined>>,
): Surfaces => {
  const surfaces = record<Surface>()
  // `Write` goes first, whatever order the keys were written in: beside it, a
  // slot of its own adds rules to it and its refusal replaces Write's.
  const ordered = Object.entries(slots).sort(
    ([left], [right]) => Number(right === 'Write') - Number(left === 'Write'),
  )
  for (const [interaction, slot] of ordered) {
    if (slot === undefined) continue
    const added = surfaceFrom(slot)
    checkRules(set, entity, `${where}${interaction}`, added.rules)
    // Write is shorthand, so it is stored as the three it stands for.
    for (const each of interaction === 'Write' ? ['Create', 'Update', 'Delete'] : [interaction]) {
      appendSurface(surfaces, each, added)
    }
  }
  return Object.freeze(surfaces)
}

const nested = (
  set: string,
  entity: AnyEntity,
  given: Readonly<
    Record<
      string,
      Readonly<Record<string, ReadonlyArray<AnyRule> | On<AnyRule, Deny> | undefined>> | undefined
    >
  >,
): Readonly<Record<string, Surfaces>> => {
  const surfaces = record<Surfaces>()
  for (const [member, slots] of Object.entries(given)) {
    if (slots !== undefined) surfaces[member] = surfacesFrom(set, entity, `${member}.`, slots)
  }
  return Object.freeze(surfaces)
}

/** A row guard's own fields, and the relation an inherited Read follows. */
const membersRead = (rule: AnyRule): ReadonlyArray<string> =>
  Match.valueTags(rule, {
    PrincipalGuard: () => [],
    RowGuard: ({ query }) => Query.dependencies(query).predicate.map(field => field.key),
    All: ({ rules }) => rules.flatMap(membersRead),
    Inherit: ({ relation }) => [relation],
  })

/** The guards attached to `entity`, every attachment merged. */
export const attached = (entity: AnyEntity): Option.Option<Attachment> =>
  Option.fromUndefinedOr(key.get(entity.metadata)[0])

/** Each Entity some descriptor of which carries guards, and whether they may hide a row of it. */
const guarded = new WeakMap<AnyEntity['identity'], { readonly hidesRows: boolean }>()

/**
 * Whether a reader may be refused a row of the Entity, by the guards of any
 * descriptor of it. Asked by identity: a relation names the Entity it points
 * at as it was declared, before a guard was attached to it.
 */
export const hidesRows = (entity: AnyEntity['identity']): boolean =>
  guarded.get(entity)?.hidesRows === true

/** Whether an attachment may refuse a reader a row: by a rule, or by having none where that denies. */
const refusesRows = (attachment: Attachment): boolean =>
  readRowsRuled(attachment) ||
  (attachment.unguarded === 'deny' && attachment.row['Read'] === undefined)

/**
 * `attached`, for a reader that enforces the guards (a server's Source or
 * writer, a SQL rule, a Sync document). A descriptor without them, of an
 * Entity another descriptor of which carries them, would be read as
 * unguarded and serve every row open, so it throws (#539). A hint reader
 * (`may`, a client's placement) keeps `attached`: a rule is declared over
 * the bare descriptor before any guard is attached.
 */
export const enforced = (entity: AnyEntity): Option.Option<Attachment> => {
  const attachment = attached(entity)
  if (Option.isNone(attachment) && guarded.has(entity.identity)) {
    throw new Error(
      `[foldkit-guard] ${entity.name} carries guards on another descriptor of it; pass the one Guards.attach returned`,
    )
  }
  return attachment
}

/**
 * Attaches guards to an Entity, per surface and interaction. A surface's list
 * is a disjunction; `always` is ANDed after it. Attaching twice appends to a
 * surface's list and replaces its refusal.
 */
export const attach =
  <Name extends string, User, E extends AnyEntity>(
    G: {
      readonly name: Name
      readonly schema: Schema.Codec<User, unknown>
      readonly unguarded: 'allow' | 'deny'
    },
    config: Attach<NoInfer<User>, NoInfer<Name>, E>,
  ) =>
  (entity: E): E => {
    Option.map(attached(entity), ({ set }) => {
      if (set !== G.name) {
        throw new Error(
          `[foldkit-guard] ${G.name}.attach: ${entity.name} carries the guards of ${set} already`,
        )
      }
    })
    const always = config.always ?? []
    checkRules(G.name, entity, 'always', always)
    const attachment: Attachment = Object.freeze({
      set: G.name,
      unguarded: G.unguarded,
      // A named interaction is the row's, as the matrix and the decisions read it.
      row: surfacesFrom(G.name, entity, '', { ...config.row, ...config.interactions }),
      members: nested(G.name, entity, config.members ?? {}),
      relations: nested(G.name, entity, config.relations ?? {}),
      always: Object.freeze([...always]),
    })
    // What the row's Read rules read, so a client placing rows knows it cannot judge a change to them.
    const filtered = [
      ...new Set(
        [...(attachment.row['Read']?.rules ?? []), ...attachment.always].flatMap(membersRead),
      ),
    ]
    // Recorded once nothing above can refuse the attachment.
    const ruled = entity.pipe(
      Entity.annotate(Metadata.combine([key.of(attachment), ReadFilter.of(filtered)])),
    )
    guarded.set(entity.identity, {
      hidesRows: hidesRows(entity.identity) || Option.exists(attached(ruled), refusesRows),
    })
    return ruled
  }

/** Every rule must allow, as one rule. Principal and row guards may mix. */
export const all = <
  const Rules extends readonly [
    Exclude<AnyRule, Inherit<string>>,
    ...ReadonlyArray<Exclude<AnyRule, Inherit<string>>>,
  ],
>(
  ...rules: Rules
): All<Rules[number]> => Object.freeze({ _tag: 'All', rules: Object.freeze([...rules]) })

/**
 * A rule everyone passes, a visitor included: a conjunction of nothing.
 * For a surface that is public under a set whose `unguarded` is `'deny'`.
 */
export const anyone: All<never> = Object.freeze<All<never>>({
  _tag: 'All',
  rules: Object.freeze([]),
})

/** This row's Read is the Read of the row its `one` relation points at. */
export const inherit = <const Relation extends string>(relation: Relation): Inherit<Relation> =>
  Object.freeze({ _tag: 'Inherit', relation })

/** A surface's guards with a refusal other than its default. */
export const on = <const Rules extends ReadonlyArray<AnyRule>, D extends Redact<unknown> | Explain>(
  rules: Rules,
  deny: D,
): On<Rules[number], D> => Object.freeze({ _tag: 'On', rules: Object.freeze([...rules]), deny })

/** A hidden member reads as `value`, typed by the member's schema. */
export const redact = <const A>(value: A): Redact<A> => Object.freeze({ _tag: 'Redact', value })

/** A refused write tells the caller `reason`. */
export const explain = (reason: string): Explain => Object.freeze({ _tag: 'Explain', reason })

/**
 * The members a row interaction's guards read, `always` included: a change
 * to one can change whether a principal may. A relation an inherited Read
 * follows counts.
 */
export const guardFields = (
  entity: AnyEntity,
  interaction: 'Read' | 'Create' | 'Update' | 'Delete' | InteractionKey,
): ReadonlyArray<string> =>
  Option.match(attached(entity), {
    onNone: () => [],
    onSome: attachment => [
      ...new Set(
        [...(attachment.row[interaction]?.rules ?? []), ...attachment.always].flatMap(membersRead),
      ),
    ],
  })

/** Who may do what, one line per surface, for review and for a committed snapshot. */
export const matrix = (entities: ReadonlyArray<AnyEntity>): string =>
  entities
    .flatMap(entity =>
      Option.match(attached(entity), {
        // A bare descriptor of a guarded Entity is not an unguarded Entity: a review reads this line.
        onNone: () => [
          guarded.has(entity.identity)
            ? `${entity.name}: guards on another descriptor (pass the one Guards.attach returned)`
            : `${entity.name}: no guards`,
        ],
        onSome: attachment =>
          linesOf(attachment).map(([where, rule]) => `${entity.name}.${where}: ${rule}`),
      }),
    )
    .join('\n')
