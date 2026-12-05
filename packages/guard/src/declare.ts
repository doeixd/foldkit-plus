/**
 * `Guards.declare`: one application's guard set, and the server's `Policy`
 * its `implement` builds.
 */
import { Context, Effect, Match, Option, Schema } from 'effect'
import {
  Expr,
  Operators,
  Query,
  type AnyEntity,
  type EntityRef,
  type ExprContext,
  type InputExpr,
  type MemoryOperators,
  type Predicate,
} from 'foldkit-entity'
import { enforced } from './attach.js'
import { Condition, deciding, readingOfGuard, readsPrincipal } from './condition.js'
import type {
  AnyGuard,
  Body,
  Builders,
  GuardSet,
  Placeholders,
  Policy,
  PrincipalOf,
  PrincipalSpec,
  RowGuard,
  RowSpec,
} from './index.js'
import { providedFrom } from './origin.js'

type AnySpec = PrincipalSpec | RowSpec<AnyEntity>

/** Names a guard set reserves for itself, which no guard may take. */
const reserved = [
  'name',
  'schema',
  'Principal',
  'key',
  'unguarded',
  'inputOf',
  'implement',
] as const
type Reserved = (typeof reserved)[number]

/** `policy` with `context` provided to every body it runs. */
const provided = <User, R, Provided extends R>(
  policy: Policy<User, R>,
  context: Context.Context<Provided>,
): Policy<User, Exclude<R, Provided>> => {
  const run = <A>(effect: Effect.Effect<A, never, R>) => Effect.provide(effect, context)
  const next: Policy<User, Exclude<R, Provided>> = {
    ...policy,
    decide: (guard, request) => run(policy.decide(guard, request)),
    readable: (entity, principal) => run(policy.readable(entity, principal)),
    readMembers: (entity, principal, members) =>
      run(policy.readMembers(entity, principal, members)),
    writable: (entity, principal, interaction) =>
      run(policy.writable(entity, principal, interaction)),
    writeMembers: (entity, principal, members, interaction) =>
      run(policy.writeMembers(entity, principal, members, interaction)),
    linkable: (entity, principal, relation, interaction) =>
      run(policy.linkable(entity, principal, relation, interaction)),
    provide: more => provided(next, more),
  }
  return providedFrom(next, policy)
}

const placeholdersOf = <User>(fields: Schema.Struct.Fields): Placeholders<User> =>
  // Built as entries, so a field named `__proto__` is a key of its own, not the prototype.
  Object.freeze(
    Object.fromEntries(
      Object.entries(fields).map(([key, schema]): [string, InputExpr<unknown>] => [
        key,
        Expr.input(`principal.${key}`, schema as unknown as Schema.Codec<unknown, unknown>),
      ]),
    ),
  ) as Placeholders<User>

/**
 * One application's guards, under `name` (its principal's Context key, and
 * what the matrix prints). `principal` is a `Schema.Struct`: its fields are
 * what a row guard reads, and its codec encodes a principal's values as
 * stored values are encoded.
 *
 * ```ts
 * const G = Guards.declare('Todos', User, guard => ({
 *   isAdmin: guard.principal(),
 *   isOwner: guard.row(TodoFields, p => Expr.eq(TodoFields.fields.ownerId, p.id)),
 * }), { key: user => user.id })
 * ```
 */
export const declare = <
  const Name extends string,
  Fields extends Schema.Struct.Fields,
  const S extends Readonly<Record<string, AnySpec>> & { readonly [K in Reserved]?: never },
>(
  name: Name,
  principal: Schema.Struct<Fields>,
  build: (guard: Builders<Schema.Struct.Type<Fields>>) => S,
  options: {
    readonly key: (user: Schema.Struct.Type<Fields>) => string
    /**
     * What a surface of a guarded Entity with no rules decides: `'deny'`
     * refuses it, `'allow'` lets everyone. Required, so an open surface is
     * a decision written down; `Guards.matrix` prints it `closed` or `open`.
     */
    readonly unguarded: 'allow' | 'deny'
    /**
     * The Entity whose row each principal is, by `key`: what a row guard's
     * `Expr.viewer` of it reads, on the server and the client alike. A set
     * without one refuses a rule that reads the viewer.
     */
    readonly viewer?: AnyEntity | undefined
  },
): GuardSet<Name, Schema.Struct.Type<Fields>, S> => {
  type User = Schema.Struct.Type<Fields>
  // The type requires it; a caller without types (or one that spelled it
  // `'Allow'`) would otherwise get a set that denies, silently.
  if (options.unguarded !== 'allow' && options.unguarded !== 'deny')
    throw new Error(
      `[foldkit-guard] ${name}: unguarded must be 'allow' or 'deny', not ${JSON.stringify(options.unguarded)}`,
    )
  const placeholders = placeholdersOf<User>(principal.fields)
  const specs = build({
    principal: () => Object.freeze({ _tag: 'PrincipalSpec' }),
    row: (entity, body) => {
      const predicate: Predicate = body(placeholders)
      const { operations } = Query.dependencies(Query.from(entity).pipe(Query.where(predicate)))
      // Who may is decided when asked, not at a write's time, which the rule is never given.
      if (operations.includes('now')) {
        throw new Error(
          `[foldkit-guard] ${name}: a rule over ${entity.name} reads Expr.now; who may do something does not move with the clock here`,
        )
      }
      if (operations.includes('viewer') && options.viewer === undefined) {
        throw new Error(
          `[foldkit-guard] ${name}: a rule over ${entity.name} reads Expr.viewer, but the set names no viewer Entity; declare it with { viewer }`,
        )
      }
      return Object.freeze({ _tag: 'RowSpec', entity, body: predicate })
    },
  })
  const guards: Record<string, AnyGuard<User>> = Object.create(null)
  for (const [guard, spec] of Object.entries(specs)) {
    if ((reserved as ReadonlyArray<string>).includes(guard)) {
      throw new Error(
        `[foldkit-guard] ${name}: "${guard}" is a name the guard set keeps for itself`,
      )
    }
    guards[guard] = Match.valueTags(spec, {
      PrincipalSpec: (): AnyGuard<User> =>
        Object.freeze({ _tag: 'PrincipalGuard', name: guard, set: name }),
      RowSpec: ({ entity, body }): AnyGuard<User> => {
        const made: RowGuard<User, AnyEntity> = Object.freeze({
          _tag: 'RowGuard',
          name: guard,
          set: name,
          entity,
          body,
          // Checks the body reads only this Entity's fields, where it is declared.
          query: Query.from(entity).pipe(Query.where(body)),
        })
        // Read here, so a body no reader in memory can hold refuses where it is written.
        readingOfGuard(made)
        return made
      },
    })
  }
  const principalNames = Object.keys(guards).filter(
    guard => guards[guard]!._tag === 'PrincipalGuard',
  )
  const encoders = Object.fromEntries(
    Object.entries(principal.fields).map(([field, schema]) => [
      field,
      Schema.encodeSync(schema as unknown as Schema.Codec<unknown, unknown>),
    ]),
  )
  const inputOf = (user: User): Readonly<Record<string, unknown>> => {
    const input: Record<string, unknown> = {}
    for (const [field, encode] of Object.entries(encoders)) {
      input[`principal.${field}`] = encode((user as Record<string, unknown>)[field])
    }
    return input
  }

  const viewerOf = (user: Option.Option<User>): Option.Option<EntityRef> =>
    Option.flatMap(Option.fromUndefinedOr(options.viewer), entity =>
      Option.map(user, each => ({ entity: entity.name, id: options.key(each) })),
    )
  // A rule reads who asks, never a time.
  const contextOf = (user: Option.Option<User>): ExprContext => ({
    viewer: viewerOf(user),
    now: Option.none(),
  })

  const isPrincipal = Schema.is(Schema.Option(principal))
  // Every claim as JSON keeps it, a set, a number past JSON's or a date
  // included: two principals that differ in one never share a key.
  const asJson = Schema.encodeSync(
    Schema.toCodecJson(principal) as unknown as Schema.Codec<unknown, unknown>,
  )

  const implement = <R>(
    bodies: Readonly<Record<string, Body<User, R>>>,
    implementation: { readonly operators?: MemoryOperators | undefined } = {},
  ): Policy<User, R> => {
    const operators = implementation.operators ?? Operators.kernel
    const missing = principalNames.filter(guard => !Object.hasOwn(bodies, guard))
    const extra = Object.keys(bodies).filter(guard => !principalNames.includes(guard))
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        `[foldkit-guard] ${name}.implement: ${[
          missing.length > 0 ? `no body for ${missing.join(', ')}` : '',
          extra.length > 0 ? `${extra.join(', ')} is not a principal guard` : '',
        ]
          .filter(part => part !== '')
          .join('; ')}`,
      )
    }
    const decide: Policy<User, R>['decide'] = (guard, { principal, interaction, row }) => {
      if (guard.set !== name) {
        return Effect.die(
          new Error(`[foldkit-guard] ${name}: "${guard.name}" belongs to ${guard.set}`),
        )
      }
      return Match.valueTags(guard, {
        PrincipalGuard: ({ name: body }) => {
          const decided = bodies[body]!(principal, { interaction })
          return Effect.isEffect(decided) ? decided : Effect.succeed(decided)
        },
        RowGuard: rowGuard =>
          Effect.succeed(
            row !== undefined &&
              // A visitor has no fields: only a guard over the row alone can hold.
              !(Option.isNone(principal) && readsPrincipal(rowGuard)) &&
              Condition.holds(
                Object.freeze({
                  _tag: 'Row' as const,
                  guard: rowGuard,
                  context: contextOf(principal),
                }),
                row,
                Option.match(principal, { onNone: () => ({}), onSome: inputOf }),
                () => false,
                operators,
              ),
          ),
      })
    }
    const decidingFor = (
      entity: AnyEntity,
      principal: Option.Option<User>,
      interaction: string,
    ) => {
      Option.map(enforced(entity), ({ set }) => {
        if (set !== name) {
          throw new Error(`[foldkit-guard] ${name}: ${entity.name} carries the guards of ${set}`)
        }
      })
      return deciding(
        guard =>
          Effect.map(decide(guard, { principal, interaction }), decision => decision === true),
        Option.isNone(principal),
        interaction,
        contextOf(principal),
      )
    }
    const policy: Policy<User, R> = {
      set: name,
      operators,
      decide,
      readable: (entity, principal) =>
        Effect.map(
          decidingFor(entity, principal, 'Read').row(entity),
          ({ condition }) => condition,
        ),
      readMembers: (entity, principal, members) =>
        decidingFor(entity, principal, 'Read').members(entity, members),
      writable: (entity, principal, interaction) =>
        decidingFor(entity, principal, interaction).row(entity),
      writeMembers: (entity, principal, members, interaction) =>
        decidingFor(entity, principal, interaction).members(entity, members),
      linkable: (entity, principal, relation, interaction) =>
        decidingFor(entity, principal, interaction).relation(entity, relation),
      inputOf: principal =>
        Option.match(principal, { onNone: () => ({}), onSome: user => inputOf(user) }),
      viewer: viewerOf,
      key: options.key,
      // Prefixed, so no user's key is the visitor's. Not `declare`'s `key`
      // alone: a re-read shared under it would read a newer request as an
      // older one's claims.
      keyOf: principal =>
        Option.match(principal, {
          onNone: () => 'visitor',
          onSome: user => `user:${JSON.stringify(asJson(user))}`,
        }),
      isPrincipal,
      provide: context => provided(policy, context),
    }
    return policy
  }

  return Object.freeze({
    ...guards,
    name,
    schema: principal as unknown as Schema.Codec<User, unknown>,
    Principal: Context.Service<PrincipalOf<Name>, Option.Option<User>>(
      `foldkit-guard/Principal/${name}`,
    ),
    key: options.key,
    unguarded: options.unguarded,
    inputOf,
    implement,
  }) as unknown as GuardSet<Name, User, S>
}
