/**
 * Who may do what, declared once on the domain.
 *
 * A guard set names its guards once, in shared code the client imports too.
 * A **principal guard** is declared by name and implemented only on the
 * server (`G.implement`), so its logic never ships. A **row guard** is an
 * `Expr` over one Entity's fields with the principal's fields as inputs: data,
 * which the SQL compiler and metakit's evaluator both run. See `guard-DESIGN.md`.
 */
import type { Context, Effect, Option, Schema } from 'effect'
import type { InteractionKey } from './attach.js'
import type { Condition, MemberRead, RowRule } from './condition.js'
import type {
  AnyEntity,
  EntityRef,
  MemoryOperators,
  AnyQuery,
  InputExpr,
  Invalid,
  Predicate,
  ReadsOf,
} from 'foldkit-entity'

/** A guard's answer: allowed, refused, or refused with a sentence the caller may read. */
export type Decision = boolean | { readonly allowed: false; readonly reason: string }

/** What a principal guard is asked about. */
export interface About {
  /** The interaction attempted: `Read`, `Update`, or one the application names. */
  readonly interaction: string
}

/**
 * The principal's fields as a row guard's body sees them: each an input named
 * `principal.<field>`, typed as the field. A body is built once, so it holds
 * these placeholders and never a value: branching on one is a type error.
 */
export type Placeholders<User> = {
  readonly [K in keyof User & string]: InputExpr<User[K]>
}

/** What `guard.principal()` declares: a name whose body the server supplies. */
export interface PrincipalSpec {
  readonly _tag: 'PrincipalSpec'
}

/** What `guard.row(entity, body)` declares: a predicate over one Entity's rows. */
export interface RowSpec<E extends AnyEntity> {
  readonly _tag: 'RowSpec'
  readonly entity: E
  readonly body: Predicate
}

/**
 * The principal a guard is for, kept in the type so a guard of one principal
 * cannot stand where another's is wanted. A function type, so it is invariant.
 */
interface ForPrincipal<User> {
  readonly '~principal'?: (user: User) => User
}

/** A guard whose body lives on the server, asked of the principal alone. */
export interface PrincipalGuard<User, Set extends string = string> extends ForPrincipal<User> {
  readonly _tag: 'PrincipalGuard'
  readonly name: string
  /** The name of the guard set it belongs to. */
  readonly set: Set
}

/** A guard over the rows of `E`: its predicate, and the query that asks it of rows. */
export interface RowGuard<
  User,
  E extends AnyEntity,
  Set extends string = string,
> extends ForPrincipal<User> {
  readonly _tag: 'RowGuard'
  readonly name: string
  readonly set: Set
  readonly entity: E
  readonly body: Predicate
  /** `from(entity).where(body)`, for an interpreter that runs queries. */
  readonly query: AnyQuery
}

export type AnyGuard<User> = PrincipalGuard<User> | RowGuard<User, AnyEntity>

type GuardOf<User, Set extends string, S> =
  S extends RowSpec<infer E> ? RowGuard<User, E, Set> : PrincipalGuard<User, Set>

/** The keys of a spec record that are principal guards: what `implement` must supply. */
type PrincipalKeys<S> = { [K in keyof S]: S[K] extends PrincipalSpec ? K : never }[keyof S]

/** A principal guard's body, on the server. */
export type Body<User, R = never> = (
  principal: Option.Option<User>,
  about: About,
) => Decision | Effect.Effect<Decision, never, R>

/** Who is asking, for one guard set: a visitor is `none`. */
export interface PrincipalOf<Name extends string> {
  readonly '~guardSet': Name
}

/** The guard set of one application, as `Guards.declare` returns it. */
export type GuardSet<Name extends string, User, S> = {
  readonly [K in keyof S]: GuardOf<User, Name, S[K]>
} & {
  readonly name: Name
  /** The principal's schema, whose fields the row guards read. */
  readonly schema: Schema.Codec<User, unknown>
  /** The server's Context key for who is asking. Authentication provides it. */
  readonly Principal: Context.Service<PrincipalOf<Name>, Option.Option<User>>
  /** A stable name for the person, whatever their claims: for what is theirs, as a cache's scope. */
  readonly key: (user: User) => string
  readonly unguarded: 'allow' | 'deny'
  /** The principal's fields as row guards' inputs, encoded as stored values are. */
  readonly inputOf: (user: User) => Readonly<Record<string, unknown>>
  /**
   * The bodies of the principal guards: every one, and nothing else. `operators`
   * runs the row guards' primitive operators in memory; `Operators.kernel` when
   * not given.
   */
  readonly implement: <R = never>(
    bodies: { readonly [K in PrincipalKeys<S>]: Body<User, R> },
    options?: { readonly operators?: MemoryOperators | undefined },
  ) => Policy<User, R>
}

/** The server's half of a guard set: every principal guard's body. */
export interface Policy<User, R = never> {
  readonly set: string
  /**
   * How a row guard's primitive operators are run in memory: by `decide`,
   * `Condition.holds` and every guarded server judging a row. Given to
   * `implement`; `Operators.kernel` when not.
   */
  readonly operators: MemoryOperators
  /**
   * Whether `guard` allows `principal`, for a row guard over `row` (its stored,
   * encoded values). A visitor passes no row guard that reads a principal's
   * fields; one over the row alone holds for a visitor too.
   */
  readonly decide: (
    guard: AnyGuard<User>,
    request: {
      readonly principal: Option.Option<User>
      readonly interaction: string
      readonly row?: Readonly<Record<string, unknown>> | undefined
    },
  ) => Effect.Effect<Decision, never, R>
  /**
   * Which rows of `entity` `principal` may read, as a condition over the row
   * with every principal guard already decided. An Entity without guards, or
   * of no set, reads `Always`.
   */
  readonly readable: (
    entity: AnyEntity,
    principal: Option.Option<User>,
  ) => Effect.Effect<Condition, never, R>
  /** The read rule of each of `members`, relations included, that has one, decided for `principal`. */
  readonly readMembers: (
    entity: AnyEntity,
    principal: Option.Option<User>,
    members: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<MemberRead>, never, R>
  /**
   * Which rows of `entity` `principal` may write by `interaction` (`Create`,
   * `Update`, `Delete`, or one the application named), as a condition over
   * the row, and what a refusal shows.
   */
  readonly writable: (
    entity: AnyEntity,
    principal: Option.Option<User>,
    interaction: 'Create' | 'Update' | 'Delete' | InteractionKey,
  ) => Effect.Effect<RowRule, never, R>
  /** The rule of each of `members` that has one for setting it, decided for `principal`. */
  readonly writeMembers: (
    entity: AnyEntity,
    principal: Option.Option<User>,
    members: ReadonlyArray<string>,
    interaction: 'Create' | 'Update',
  ) => Effect.Effect<ReadonlyArray<MemberRead>, never, R>
  /** A relation's rule for linking or unlinking a row, when it has one. */
  readonly linkable: (
    entity: AnyEntity,
    principal: Option.Option<User>,
    relation: string,
    interaction: 'Link' | 'Unlink',
  ) => Effect.Effect<Option.Option<RowRule>, never, R>
  /** The principal's fields as row guards' inputs; a visitor has none. */
  readonly inputOf: (principal: Option.Option<User>) => Readonly<Record<string, unknown>>
  /**
   * Who the principal is as a row: `declare`'s `viewer` Entity, by `key`.
   * What a rule's `Expr.viewer` reads, and the server's viewer:
   * `RemoteServer.make({ viewer: Policy.viewer })`. None for a visitor, and
   * for a set that names no `viewer`.
   */
  readonly viewer: (principal: Option.Option<User>) => Option.Option<EntityRef>
  /**
   * Who the principal is: `declare`'s `key`, the same function as `G.key`,
   * here for a server seam that holds the Policy and not the set. Not
   * `keyOf`, which names a principal by every field, for sharing re-reads.
   */
  readonly key: (user: User) => string
  /**
   * Who is asking, as the rules see it: every field of the principal, encoded,
   * a visitor included. Two requests by one person with the same claims answer
   * alike, so a live hub shares their re-reads; a changed claim is not shared.
   *
   * ```ts
   * RemoteServer.liveHub(sources, { key: Policy.keyOf })
   * ```
   */
  readonly keyOf: (principal: Option.Option<User>) => string
  /**
   * Whether `value` is this set's principal, an `Option` of its schema: for a
   * seam that is handed the principal untyped.
   */
  readonly isPrincipal: (value: unknown) => value is Option.Option<User>
  /**
   * This Policy with services its bodies need provided, such as a membership
   * lookup. The read seams (`GuardDrizzle.visible`, `GuardServer.memory`,
   * `GuardSync`) take a Policy that needs nothing more: a read rule runs inside
   * a read whose requirements are its Source's. Provide what stays put here,
   * once; carry what changes per request in the principal. A seam built from
   * the result counts as built from this Policy: `validate` checks the rules,
   * not the services given them. `GuardSync.authorize` runs bodies
   * synchronously, so what it is given must answer without suspending.
   *
   * ```ts
   * const ReadPolicy = Policy.provide(Context.make(Memberships, memberships))
   * ```
   */
  readonly provide: <Provided extends R>(
    context: Context.Context<Provided>,
  ) => Policy<User, Exclude<R, Provided>>
}

/** The builders a guard set's declaration is given, typed by its principal. */
export interface Builders<User> {
  /** A guard decided from the principal alone, by a body only the server has. */
  readonly principal: () => PrincipalSpec
  /**
   * A guard over `entity`'s rows: a predicate with the principal's fields as
   * inputs. A predicate reading another Entity's fields is refused where it
   * is written; one typed plain `Predicate` is checked when the set is
   * declared.
   */
  readonly row: <E extends AnyEntity, P extends RuleOver<P, E['name']>>(
    entity: E,
    body: (principal: Placeholders<User>) => P,
  ) => RowSpec<E>
}

/**
 * What a rule over the Entity `Name` may be: a predicate reading `Name`'s
 * fields and relations, inputs and the viewer, or one whose reads are unknown
 * to the type (a plain `Predicate`).
 */
type RuleOver<P, Name extends string> =
  string extends ReadsOf<P>
    ? Predicate
    : [ReadsOf<P>] extends [Name]
      ? Predicate
      : Predicate & Invalid<`foldkit-guard: a rule over ${Name} reads ${Exclude<ReadsOf<P>, Name>}`>

export { Condition, type MemberRead, type RowRule } from './condition.js'
export { May, MaySchema, type MayAnswer } from './may.js'
export { ME, type MeEntity } from './me.js'
export {
  Interaction,
  type All,
  type AnyRule,
  type Attach,
  type Attachment,
  type Deny,
  type Explain,
  type Inherit,
  type InteractionKey,
  type On,
  type Redact,
  type RuleFor,
  type Surface,
} from './attach.js'

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as Guards from './guards.js'
