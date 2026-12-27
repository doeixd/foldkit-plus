/**
 * `foldkit-guard/policy`: a guard set's principal guards implemented, on the
 * server. A subpath of its own, so a page that declares the set (or predicts
 * with `Guards.may`) never imports the bodies' runner, and a server that
 * reads through `GuardSync` or `GuardDrizzle` alone needs no Remote server.
 */
import { Context, Effect, Match, Option, Schema } from 'effect'
import {
  Operators,
  type AnyEntity,
  type EntityRef,
  type ExprContext,
  type MemoryOperators,
} from 'foldkit-entity'
import { enforced } from './attach.js'
import { Condition, deciding, readsPrincipal } from './condition.js'
import { declarationOf } from './declared.js'
import type { Body, Policy, PrincipalGuard } from './index.js'
import { providedFrom } from './origin.js'

/** The principal of a guard set, as its `key` takes it. */
type UserOf<G> = G extends { readonly key: (user: infer User) => string } ? User : never

/** The names of a guard set's principal guards. */
type PrincipalGuardsOf<G> = {
  [K in keyof G]: G[K] extends PrincipalGuard<any, any> ? K : never
}[keyof G]

/** The services the bodies of `B` need, read from the Effects they return. */
type RequirementsOf<B> = {
  [K in keyof B]: B[K] extends (...args: never) => infer Out
    ? Out extends Effect.Effect<any, any, infer R>
      ? R
      : never
    : never
}[keyof B]

/** A body for each of `G`'s principal guards: what `implement` is given. */
export type Bodies<G, R = never> = {
  readonly [K in PrincipalGuardsOf<G>]: Body<UserOf<G>, R>
}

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

/**
 * The server's `Policy` for the guard set `set`: a body for every principal
 * guard, and nothing else. `operators` runs the row guards' primitive
 * operators in memory; `Operators.kernel` when not given.
 *
 * ```ts
 * export const Policy = GuardPolicy.implement(G, {
 *   isAdmin: principal => Option.exists(principal, user => user.role === 'admin'),
 * })
 * ```
 */
export const implement = <
  G extends {
    readonly name: string
    readonly key: (user: never) => string
    readonly inputOf: (user: never) => Readonly<Record<string, unknown>>
  },
  // A key past the principal guards is `never`, so the mistake is reported on it.
  B extends Bodies<G, any> & { readonly [K in Exclude<keyof B, PrincipalGuardsOf<G>>]: never },
>(
  set: G,
  bodies: B,
  implementation: { readonly operators?: MemoryOperators | undefined } = {},
): Policy<UserOf<G>, RequirementsOf<B>> => {
  type User = UserOf<G>
  type R = RequirementsOf<B>
  const name = set.name
  const key = set.key as (user: User) => string
  const inputOf = set.inputOf as (user: User) => Readonly<Record<string, unknown>>
  const { principal, viewer, principalGuards } = declarationOf(set)
  const byName = bodies as Readonly<Record<string, Body<User, R>>>
  const operators = implementation.operators ?? Operators.kernel
  const missing = principalGuards.filter(guard => !Object.hasOwn(byName, guard))
  const extra = Object.keys(byName).filter(guard => !principalGuards.includes(guard))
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

  const viewerOf = (user: Option.Option<User>): Option.Option<EntityRef> =>
    Option.flatMap(viewer, entity =>
      Option.map(user, each => ({ entity: entity.name, id: key(each) })),
    )
  // A rule reads who asks, never a time.
  const contextOf = (user: Option.Option<User>): ExprContext => ({
    viewer: viewerOf(user),
    now: Option.none(),
  })
  const isPrincipal = Schema.is(Schema.Option(principal)) as (
    value: unknown,
  ) => value is Option.Option<User>
  // Every claim as JSON keeps it, a set, a number past JSON's or a date
  // included: two principals that differ in one never share a key.
  const asJson = Schema.encodeSync(
    Schema.toCodecJson(principal) as unknown as Schema.Codec<unknown, unknown>,
  )

  const decide: Policy<User, R>['decide'] = (guard, { principal, interaction, row }) => {
    if (guard.set !== name) {
      return Effect.die(
        new Error(`[foldkit-guard] ${name}: "${guard.name}" belongs to ${guard.set}`),
      )
    }
    return Match.valueTags(guard, {
      PrincipalGuard: ({ name: body }) => {
        const decided = byName[body]!(principal, { interaction })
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
  const decidingFor = (entity: AnyEntity, principal: Option.Option<User>, interaction: string) => {
    Option.map(enforced(entity), ({ set }) => {
      if (set !== name) {
        throw new Error(`[foldkit-guard] ${name}: ${entity.name} carries the guards of ${set}`)
      }
    })
    return deciding(
      guard => Effect.map(decide(guard, { principal, interaction }), decision => decision === true),
      Option.isNone(principal),
      interaction,
      contextOf(principal),
    )
  }
  /**
   * `rules`, decided for `principal`, with a warning in the server's log for each whose guards
   * cannot read the principal's fields: every reader denies it (`Condition.inputProblem`), and
   * who asks is told only that.
   */
  const told = <A>(
    rules: Effect.Effect<A, never, R>,
    principal: Option.Option<User>,
    conditions: (rules: A) => ReadonlyArray<Condition>,
  ): Effect.Effect<A, never, R> =>
    Effect.tap(rules, decided =>
      Effect.forEach(
        conditions(decided).flatMap(condition =>
          Option.toArray(Condition.inputProblem(condition, policy.inputOf(principal))),
        ),
        problem => Effect.logWarning(`[foldkit-guard] ${name}: ${problem}`),
        { discard: true },
      ),
    )
  const conditionOf = ({ condition }: { readonly condition: Condition }) => condition
  const policy: Policy<User, R> = {
    set: name,
    operators,
    decide,
    readable: (entity, principal) =>
      Effect.map(
        told(decidingFor(entity, principal, 'Read').row(entity), principal, rule => [
          rule.condition,
        ]),
        conditionOf,
      ),
    readMembers: (entity, principal, members) =>
      told(decidingFor(entity, principal, 'Read').members(entity, members), principal, rules =>
        rules.map(conditionOf),
      ),
    writable: (entity, principal, interaction) =>
      told(decidingFor(entity, principal, interaction).row(entity), principal, rule => [
        rule.condition,
      ]),
    writeMembers: (entity, principal, members, interaction) =>
      told(decidingFor(entity, principal, interaction).members(entity, members), principal, rules =>
        rules.map(conditionOf),
      ),
    linkable: (entity, principal, relation, interaction) =>
      told(
        decidingFor(entity, principal, interaction).relation(entity, relation),
        principal,
        rule => Option.toArray(rule).map(conditionOf),
      ),
    inputOf: principal =>
      Option.match(principal, { onNone: () => ({}), onSome: user => inputOf(user) }),
    viewer: viewerOf,
    key,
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

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
