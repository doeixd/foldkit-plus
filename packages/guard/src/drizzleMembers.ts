/**
 * A guard set's read rules as `foldkit-remote-drizzle` bindings' `visible`:
 * each principal guard decided, what is left compiled to SQL over the table,
 * and an inherited Read a subquery over the related table's own rule.
 */
import { and, or, sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Option } from 'effect'
import { Operators, Query, type AnyEntity, type AnyQuery } from 'foldkit-entity'
import {
  DrizzleOperators,
  bodyOperations,
  compileWhere,
  idColumn,
  type AnyEntityBinding,
  type Visible,
} from 'foldkit-remote-drizzle'
import { RemoteServerError } from 'foldkit-remote-server'
import { enforced, flattenRules, surfaceOf, type AnyRule } from './attach.js'
import type { Condition } from './condition.js'
import type { Policy } from './index.js'
import { rowRules } from './placed.js'

// A declaration, not an arrow, so a call narrows what follows it.
function fail(message: string): never {
  throw new Error(`[foldkit-guard] GuardDrizzle.visible: ${message}`)
}

/** Every rule that decides who may read a row of `entity`. */
const readRules = (entity: AnyEntity): ReadonlyArray<AnyRule> =>
  Option.match(enforced(entity), {
    onNone: () => [],
    onSome: attachment => [...attachment.always, ...(attachment.row['Read']?.rules ?? [])],
  })

/** Every rule that decides who may read `member` of `entity`, its row's aside. */
const memberReadRules = (entity: AnyEntity, member: string): ReadonlyArray<AnyRule> => {
  const interaction = 'Read'
  const target = Object.hasOwn(entity.relations, member)
    ? ({ _tag: 'Relation', relation: member, interaction } as const)
    : ({ _tag: 'Member', member, interaction } as const)
  return Option.match(
    Option.flatMap(enforced(entity), attachment => surfaceOf(attachment, target)),
    { onNone: () => [], onSome: ({ rules }) => rules },
  )
}

const nothing = sql`1 = 0`

/**
 * The `visible` rule of each of `entities`, the Entities as `Guards.attach`
 * returned them, by name, for `bind`'s storage. Checked here, before any
 * request: a row guard this compiler cannot run, and an inherited Read whose
 * Entity is not listed, has no Read rule, or leads back to itself, throw.
 * `operators` is the SQL table each rule is checked against here and compiled
 * by (the kernel's when not given), and the policy's table decides what a rule
 * reads from the input alone, so a server that starts can compile every rule
 * whatever table its bindings were given. Give it the bindings' SQL table, so
 * a rule and a query over one operator compile it alike.
 *
 * The rules of an Entity's members go with its rows' (`Visible.members`): a list,
 * a count or an exists found by `Note.project` shows only the notes whose
 * `project` the principal may read.
 *
 * ```ts
 * const visible = GuardDrizzle.visible(Policy, [Todo, Project])
 * bind(Domain, { Todo: { table: todos, visible: visible.Todo, … }, … })
 * ```
 */
export const visible = <User, const Es extends ReadonlyArray<AnyEntity>>(
  policy: Policy<User>,
  entities: Es,
  options: { readonly operators?: DrizzleOperators | undefined } = {},
): { readonly [K in Es[number]['name']]: Visible } => {
  const sqlOperators = options.operators ?? DrizzleOperators.kernel
  const byName = new Map(entities.map(entity => [entity.name, entity] as const))
  const inherits = new Map<
    string,
    ReadonlyArray<{ readonly target: string; readonly relation: string }>
  >()
  const bodies = new Map<
    string,
    ReadonlyArray<{ readonly name: string; readonly body: AnyQuery }>
  >()
  /** What `guard` compiles over `entity`, refused where SQL here runs less than it needs. */
  const bodyOf = (
    entity: AnyEntity,
    guard: Extract<AnyRule, { readonly _tag: 'RowGuard' }>,
  ): { readonly name: string; readonly body: AnyQuery } => {
    // The kernel's operators (`Expr.add`) are metakit's operations, whose SQL it lowers.
    const missing = Query.unsupported(guard.query, bodyOperations, {
      has: operator => Operators.kernel.has(operator) || sqlOperators.has(operator),
      versions: sqlOperators.versions,
    })
    if (missing.length > 0) {
      fail(
        `${entity.name}'s ${guard.name} needs ${missing.join(', ')}, which SQL here does not run`,
      )
    }
    return { name: `${entity.name}.${guard.name}`, body: guard.query }
  }
  for (const entity of entities) {
    const targets: Array<{ readonly target: string; readonly relation: string }> = []
    const rules: Array<{ readonly name: string; readonly body: AnyQuery }> = []
    for (const rule of flattenRules(readRules(entity))) {
      Match.valueTags(rule, {
        PrincipalGuard: () => {},
        RowGuard: guard => {
          rules.push(bodyOf(entity, guard))
        },
        All: () => {},
        Inherit: ({ relation }) => {
          const target = entity.relations[relation]!.target().name
          const guarded = byName.get(target)
          if (guarded === undefined) {
            fail(`${entity.name} inherits ${target}'s Read, but ${target} is not listed`)
          }
          if (readRules(guarded).length === 0) {
            fail(`${entity.name} inherits ${target}'s Read, but ${target} has no Read rule`)
          }
          targets.push({ target, relation })
        },
      })
    }
    inherits.set(entity.name, targets)
    bodies.set(entity.name, rules)
  }
  // A loop of inherited Reads would be a subquery that never ends.
  const closure = (name: string, path: ReadonlyArray<string>): ReadonlyArray<string> => {
    if (path.includes(name)) fail(`inherited Reads loop: ${[...path, name].join(' → ')}`)
    return [
      name,
      ...(inherits.get(name) ?? []).flatMap(({ target }) => closure(target, [...path, name])),
    ]
  }
  const reaches = new Map(
    entities.map(entity => [entity.name, [...new Set(closure(entity.name, []))]]),
  )

  /** Where the link an inherited Read follows is stored. */
  const inheritedOn = (name: string, binding: AnyEntityBinding, relation: string) => {
    const storage = binding.relations[relation]
    if (storage === undefined || storage.kind !== 'one') {
      return fail(`${name}.${relation} is inherited, so it must be stored as a foreign key here`)
    }
    return storage
  }

  /** `condition` over `binding`; `conditions` are the Read rules of the rows an inherited one is of. */
  const compile = (
    name: string,
    binding: AnyEntityBinding,
    condition: Condition,
    conditions: ReadonlyMap<string, Condition>,
    input: Readonly<Record<string, unknown>>,
  ): SQL | undefined => {
    const of = (condition: Condition): SQL | undefined =>
      Match.valueTags(condition, {
        Always: () => undefined,
        Never: () => nothing,
        // By the tables the rule was checked against: the SQL one given here, and
        // the policy's for what is decided from the input alone, as Guard judges.
        // A rule reads the rows it reaches as they are stored: it is the server's
        // decision, as a principal guard's body is, not a read by the principal.
        Row: ({ guard, context }) =>
          and(
            ...compileWhere(
              guard.query,
              {
                ...binding,
                operators: { memory: policy.operators, sql: sqlOperators },
                context,
                visibleOf: () => Option.none(),
              },
              input,
              `${name}.${guard.name}`,
            ),
          ),
        And: ({ conditions: parts }) => and(...parts.map(of)),
        // `Condition.or` folds away a part that admits every row, so each part here is SQL.
        Or: ({ conditions: parts }) => or(...parts.map(of)),
        Inherit: ({ relation }) => {
          const storage = inheritedOn(name, binding, relation)
          const target = storage.entity
          const where =
            compile(target.name, target, conditions.get(target.name)!, conditions, input) ??
            sql`1 = 1`
          return sql`${storage.field} in (select ${idColumn(target)} from ${target.table} where ${where})`
        },
      })
    return of(condition)
  }

  /** A `Visible` of what `decide` settles for a principal, as `compiled` makes SQL of it. */
  const deciding =
    <A>(
      name: string,
      decide: (principal: Option.Option<User>) => Effect.Effect<A>,
      compiled: (
        decided: A,
        self: AnyEntityBinding,
        input: Readonly<Record<string, unknown>>,
      ) => SQL | undefined,
    ): Visible =>
    (principal, self) => {
      if (!policy.isPrincipal(principal)) {
        return Effect.die(
          new Error(`[foldkit-guard] ${name}: the principal is not an Option of the guard set's`),
        )
      }
      return Effect.flatMap(decide(principal), decided =>
        Effect.try({
          try: () => compiled(decided, self, policy.inputOf(principal)),
          // What the compiler says names the rule's members and operators: for the report.
          catch: cause =>
            new RemoteServerError({
              message: `${name}'s Read rule could not be compiled to SQL`,
              cause,
            }),
        }),
      )
    }
  const visible = (name: string): Visible =>
    deciding(
      name,
      principal =>
        Effect.forEach(reaches.get(name)!, each =>
          Effect.map(
            policy.readable(byName.get(each)!, principal),
            condition => [each, condition] as const,
          ),
        ),
      (decided, self, input) => {
        const conditions = new Map(decided)
        return compile(name, self, conditions.get(name)!, conditions, input)
      },
    )
  /** The Read rules of `members` of `entity`, all of which a row must pass. A member's inherits none. */
  const visibleMembers =
    (entity: AnyEntity) =>
    (members: ReadonlyArray<string>): Visible => {
      const rules = members.flatMap(member =>
        flattenRules(memberReadRules(entity, member)).flatMap(rule =>
          Match.value(rule).pipe(
            Match.tag('RowGuard', guard => [bodyOf(entity, guard)]),
            Match.orElse(() => []),
          ),
        ),
      )
      return Object.assign(
        deciding(
          entity.name,
          principal => policy.readMembers(entity, principal, members),
          (decided, self, input) =>
            and(
              ...decided.map(({ condition }) =>
                compile(entity.name, self, condition, new Map(), input),
              ),
            ),
        ),
        { rules: (self: AnyEntityBinding) => rules.map(rule => ({ ...rule, over: self })) },
      )
    }
  /** The bodies `compile` compiles over `binding`, each over the binding it does: an inherited Read's over its Entity's. */
  const rulesOver = (
    name: string,
    binding: AnyEntityBinding,
  ): ReturnType<NonNullable<Visible['rules']>> => [
    ...bodies.get(name)!.map(rule => ({ ...rule, over: binding })),
    ...inherits
      .get(name)!
      .flatMap(({ target, relation }) =>
        rulesOver(target, inheritedOn(name, binding, relation).entity),
      ),
  ]
  const checked = (entity: AnyEntity): Visible =>
    Object.assign(visible(entity.name), {
      rules: (self: AnyEntityBinding) => rulesOver(entity.name, self),
      members: visibleMembers(entity),
    })
  return Object.fromEntries(
    entities.map(entity => [entity.name, rowRules.add(checked(entity), policy, [entity])]),
  ) as {
    readonly [K in Es[number]['name']]: Visible
  }
}
