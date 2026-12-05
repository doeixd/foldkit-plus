/**
 * `Guards.declare`: one application's guard set. Its principal guards'
 * bodies are the server's, given to `GuardPolicy.implement`.
 */
import { Context, Match, Option, Schema } from 'effect'
import { Expr, Query, type AnyEntity, type InputExpr, type Predicate } from 'foldkit-entity'
import { readingOfGuard } from './condition.js'
import { record } from './declared.js'
import type {
  AnyGuard,
  Builders,
  GuardSet,
  Placeholders,
  PrincipalOf,
  PrincipalSpec,
  RowGuard,
  RowSpec,
} from './index.js'

type AnySpec = PrincipalSpec | RowSpec<AnyEntity>

/** Names a guard set reserves for itself, which no guard may take. */
const reserved = ['name', 'schema', 'Principal', 'key', 'unguarded', 'inputOf'] as const
type Reserved = (typeof reserved)[number]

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

  const set = Object.freeze({
    ...guards,
    name,
    schema: principal as unknown as Schema.Codec<User, unknown>,
    Principal: Context.Service<PrincipalOf<Name>, Option.Option<User>>(
      `foldkit-guard/Principal/${name}`,
    ),
    key: options.key,
    unguarded: options.unguarded,
    inputOf,
  }) as unknown as GuardSet<Name, User, S>
  return record(set, {
    principal: principal as unknown as Schema.Struct<Schema.Struct.Fields>,
    viewer: Option.fromUndefinedOr(options.viewer),
    principalGuards: Object.keys(guards).filter(guard => guards[guard]!._tag === 'PrincipalGuard'),
  })
}
