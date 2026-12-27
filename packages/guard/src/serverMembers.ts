/**
 * A guard set's read rules as `foldkit-remote-server`'s seams: an
 * `EntitySource.filter` from each member's Read rule, and `RemoteServer.memory`'s
 * `readable` and `filter` from the row's, and a check at startup that a server
 * applies them. A subpath, so the shared declaration the browser imports never
 * brings the server along.
 */
import {
  Array as Arr,
  Effect,
  Match,
  Option,
  Order,
  Schema,
  SchemaAST,
  Struct,
  identity,
} from 'effect'
import {
  Derivation,
  Entity,
  Expr,
  Query,
  OutOfRangeError,
  QueryEvaluateError,
  Write,
  askedMembers,
  dependenciesOf,
  supported,
  type AnyEntity,
  type AnyQuery,
  type Invariant,
  type Operation,
} from 'foldkit-entity'
import {
  Diagnostics,
  RemoteForbidden,
  type MutationDescriptor,
  type RemoteUnauthenticated,
  type ReportDiagnostic,
} from 'foldkit-remote'
import {
  RemoteInvalid,
  RemoteServer,
  DeleteOutcome,
  RemoteServerError,
  RowRequirement,
  StoredRow,
  authorizedFields,
  memberNames,
  underEachName,
  type Asked,
  type EntityRecord,
  type EntitySource,
  type EntityWriter,
  type MemberHolds,
  type MemberNames,
  type MemberRef,
  type SharedMembers,
  type MutationOutcome,
  type MutationRefused,
  type MutationSource,
  type MemoryReadable,
  type ReadPlan,
  type ServerDefinition,
  type StoreRequirement,
  type CascadeRequirement,
  type ClearRequirement,
  type UpdateRequirement,
  type WriteRequirement,
  type WriteWhen,
} from 'foldkit-remote-server'
import {
  attachedRules,
  enforced,
  reachingGuards,
  readDecided,
  reachingRules,
  readRowsRuled,
  readRuled,
  readsRow,
  surfaceOf,
  type Attachment,
  type Deny,
  type InteractionKey,
} from './attach.js'
import {
  Condition,
  saying,
  tellsOfHidden,
  unexplained,
  type MemberRead,
  type RowRule,
} from './condition.js'
import type { Policy } from './index.js'
import { answerOf, mayConditions, mayRules, type MayAnswer } from './may.js'
import { ME, type MeEntity } from './me.js'
import { memberRules, rowRules, writeRules } from './placed.js'
import { computeRefused, unpinnedWrites } from './diagnostics.js'

export type { ComputeRefused, GuardDiagnostic, UnpinnedWrites } from './diagnostics.js'

const noMembers = (record: EntityRecord) => record

/**
 * Every operation a row guard can be written with; a rule has no row after a write
 * (`next`). A path and an exists are not run by the policy: they are the store's, and
 * each place that hands it a rule refuses there what that store cannot run
 * (`GuardDrizzle.visible`, `GuardServer.writer`, `GuardServer.memory`).
 */
const ruleOperations = Struct.keys({
  eq: true,
  isNull: true,
  isNotNull: true,
  contains: true,
  in: true,
  and: true,
  or: true,
  not: true,
  compare: true,
  viewer: true,
  now: true,
  path: true,
  exists: true,
} satisfies Record<Exclude<Operation, 'next'>, true>)

/** A row nothing was read of: every rule that reads a row refuses it. */
const nothingRead = StoredRow.read({}, [])

/** What `shared` says is one value, in the same words however it is said. */
const oneValue = (shared: SharedMembers): string => {
  const names = memberNames(shared)
  const each = shared
    .flat()
    .filter(name => names.others(name).length > 0)
    .map(name => Arr.sort(names.all([name]), Order.String).join(' and '))
  return Arr.sort(new Set(each), Order.String).join(', ') || 'no two members'
}

/** Whether `member`'s value has a Read rule, under this or another of its names. */
const valueRuled = (attachment: Attachment, names: MemberNames, member: string): boolean =>
  names.all([member]).some(name => readRuled(attachment, name))

/**
 * A rule of `of`'s member, as a write that names `written` is refused by it: without
 * its `explain` where the member is another name of a value written, and one its
 * writer may not read.
 */
const askedThrough =
  (of: AnyEntity, names: MemberNames, written: ReadonlySet<string>) =>
  <Rule extends { readonly deny: Deny }>(rule: Rule, member: string): Rule =>
    !written.has(member) && Option.exists(enforced(of), ruled => valueRuled(ruled, names, member))
      ? unexplained(rule)
      : rule

/** The members of `fields` whose value has a Read rule, once each. */
const hiddenOf = (
  attachment: Attachment,
  names: MemberNames,
  fields: ReadonlyArray<{ readonly key: string }>,
): ReadonlyArray<string> => [
  ...new Set(fields.map(field => field.key).filter(key => valueRuled(attachment, names, key))),
]

/** What `member` of `entity` holds: the id of its target's row, or its field's value. */
const holdsOf =
  (entity: AnyEntity) =>
  (member: string): MemberHolds => {
    if (Object.hasOwn(entity.relations, member))
      return { target: entity.relations[member]!.target().name }
    if (Object.hasOwn(entity.fields, member)) return { field: entity.fields[member]!.schema }
    throw new Error(`[foldkit-guard] ${entity.name} has no member "${member}" to share a value`)
  }

/** Each guarded writer's `revision`, or none: one a change can fall between check and write of. */
const pins = new WeakMap<object, Option.Option<string>>()
/**
 * The members each guarded writer keeps as one value: of the Entity it writes, and of
 * each whose links its delete clears under their own rules.
 */
const oneValues = new WeakMap<object, ReadonlyMap<string, SharedMembers>>()

/** A ref key's two halves, `Entity:id`; `none` for anything else. */
const refOf = (value: unknown): Option.Option<{ readonly entity: string; readonly id: string }> => {
  if (typeof value !== 'string') return Option.none()
  const split = value.indexOf(':')
  return split <= 0
    ? Option.none()
    : Option.some({ entity: value.slice(0, split), id: value.slice(split + 1) })
}

/**
 * `Guards.me`'s Source: the one row, `me`, as the asker is, with `may`
 * answered by `policy`. `signedIn` is whether the server answered as
 * someone; `key` is their `key`. Any other id is no row.
 *
 * ```ts
 * RemoteServer.make({ entities: [GuardServer.me(Me, Policy), …] })
 * ```
 */
export const me = <User, R>(
  entity: MeEntity,
  policy: Policy<User, R>,
): EntitySource<Option.Option<User>, R> => {
  // Otherwise every read would die deciding another set's guards.
  Option.map(enforced(entity), ({ set }) => {
    if (set !== policy.set) {
      throw new Error(
        `[foldkit-guard] GuardServer.me: Me carries the guards of ${set}, not ${policy.set}`,
      )
    }
  })
  return {
    ...RemoteServer.entity<Option.Option<User>, R>(entity, {
      judges: true,
      read: ({ ids, judged, principal }) =>
        Effect.succeed(
          ids
            .filter(id => id === ME)
            .map(id => {
              const values = {
                id,
                signedIn: Option.isSome(principal),
                // Encoded, as a Source answers: `null` for a visitor.
                key: Option.match(principal, {
                  onNone: () => null,
                  onSome: policy.key,
                }),
              }
              return {
                id,
                values,
                ...(judged === undefined ? {} : { stored: StoredRow.read(values, judged) }),
              }
            }),
        ),
      filter: filter(entity, policy),
    }),
    // Its Read rule as this Source applies it: only the asker's own row,
    // which `Guards.me` lets anyone read. One per call: the registry is keyed
    // by it, and another call is for another Policy.
    visible: rowRules.add(Object.freeze({ reads: 'the asker’s own row' }), policy, [entity]),
  }
}

/**
 * An `EntitySource.filter` for `entity`: each requested member with a Read
 * rule is decided per record, omitted or redacted where the rule refuses.
 * A rule is judged over the row as its store holds it (`EntityRecord.stored`),
 * which `read` answers beside what it shows: a Source that says nothing of it
 * (`EntitySource.judges`) shows no member that has a rule. A value its Source gives
 * under two names (`EntitySource.sharedMembers`) is held to the rules of both: where
 * one refuses, the other name is left out too.
 *
 * ```ts
 * RemoteServer.entity(Todo, { read, filter: GuardServer.filter(Todo, Policy) })
 * ```
 */
export const filter = <User, R>(entity: AnyEntity, policy: Policy<User, R>) => {
  enforced(entity)
  return memberRules.add(
    Effect.fn('guard.readPlan', { attributes: { entity: entity.name } })(function* (
      principal: Option.Option<User>,
      fields: readonly string[],
      shared: SharedMembers = [],
    ): Effect.fn.Return<ReadPlan, never, R> {
      const names = memberNames(shared)
      const may = asksMay(entity, fields)
        ? Option.some(yield* mayOf(entity, policy, principal))
        : Option.none<MayPlan>()
      const requested = Option.match(may, {
        onNone: () => fields,
        // `id` too, so a row is read when nothing else of it is asked.
        onSome: () => [...new Set(['id', ...fields])],
      })
      // The members `may` is judged by too, asked or not: an answer resting on one its
      // reader may not see is left out.
      const members = yield* policy.readMembers(
        entity,
        principal,
        names.all(
          new Set([
            ...requested,
            ...Option.match(may, { onNone: () => [], onSome: plan => plan.judged }),
          ]),
        ),
      )
      if (members.length === 0 && Option.isNone(may)) return { fields, apply: noMembers, hides: [] }
      const input = policy.inputOf(principal)
      const decided = members.map(member => ({
        ...member,
        // A redacted value is a decoded one; the record holds what the store holds.
        redacted: Match.valueTags(member.deny, {
          Redact: deny =>
            Option.some(
              Schema.encodeSync(
                (entity.members as Readonly<Record<string, { readonly schema: Schema.Top }>>)[
                  member.member
                ]!.schema as unknown as Schema.Codec<unknown, unknown>,
              )(deny.value),
            ),
          NotFound: () => Option.none(),
          Omit: () => Option.none(),
          Forbidden: () => Option.none(),
          Explain: () => Option.none(),
        }),
      }))
      return {
        fields: requested,
        judged: [
          ...new Set([
            ...Option.match(may, { onNone: () => [], onSome: ({ judged }) => judged }),
            ...members.flatMap(({ condition }) => Condition.members(condition)),
          ]),
        ],
        apply: record => {
          const stored = record.stored ?? nothingRead
          const values: Record<string, unknown> = { ...record.values }
          const refusing = decided.filter(
            // Member rules carry no inherited Read: only a row's Read may inherit.
            ({ condition }) =>
              !Condition.holds(condition, stored, input, () => false, policy.operators),
          )
          const hidden = new Set(names.all(refusing.map(({ member }) => member)))
          // A redaction stands in for the member it is declared of, and for no other name.
          const instead = new Map(
            refusing.flatMap(({ member, redacted }) =>
              Option.toArray(Option.map(redacted, value => [member, value] as const)),
            ),
          )
          for (const member of hidden) {
            if (!Object.hasOwn(values, member)) continue
            if (instead.has(member)) values[member] = instead.get(member)
            else delete values[member]
          }
          Option.map(may, ({ answer }) => {
            values.may = answer(stored, hidden)
          })
          return { ...record, values }
        },
        hides: names.all(members.map(({ member }) => member)),
      }
    }),
    policy,
    [entity],
  )
}

/**
 * `RemoteServer.memory`'s `readable` and `filter` for `entities`, the
 * Entities as `Guards.attach` returned them. A row's Read is decided per
 * stored row, an inherited Read by looking the related row up; an Entity
 * not listed is read by everyone. A list, a count and an exists are of the rows
 * whose link the principal may read, by the link's own rule. A Read rule that reads another row (a
 * path, an exists) is refused here: each stored row is judged alone, and
 * only a statement judges such a rule (`GuardDrizzle.visible`).
 */
export const memory = <User>(policy: Policy<User>, entities: ReadonlyArray<AnyEntity>) => ({
  readable: rowRules.add(
    (
      principal: Option.Option<User>,
      row: (entity: string, id: string) => Option.Option<Readonly<Record<string, unknown>>>,
    ): Effect.Effect<MemoryReadable> =>
      Effect.map(
        Effect.forEach(entities, entity =>
          Effect.all([
            Effect.succeed(entity.name),
            policy.readable(entity, principal),
            policy.readMembers(entity, principal, Object.keys(entity.relations)),
          ]),
        ),
        (decided): MemoryReadable => {
          const conditions = new Map(decided.map(([name, row]) => [name, row]))
          const links = new Map(decided.map(([name, , members]) => [name, members]))
          const linkRules = (entity: string, members: ReadonlyArray<string>) =>
            (links.get(entity) ?? []).filter(({ member }) => members.includes(member))
          const input = policy.inputOf(principal)
          // `seen` stops a cycle of inherited Reads, which would otherwise never end.
          const holds = (
            entity: string,
            values: Readonly<Record<string, unknown>>,
            seen: ReadonlySet<string>,
          ): boolean => {
            const condition = conditions.get(entity)
            if (condition === undefined) return true
            return Condition.holds(
              condition,
              StoredRow.whole(values, Condition.members(condition)),
              input,
              relation =>
                Option.match(refOf(values[relation]), {
                  onNone: () => false,
                  onSome: ref => {
                    const key = `${ref.entity}:${ref.id}`
                    if (seen.has(key)) return false
                    return Option.match(row(ref.entity, ref.id), {
                      onNone: () => false,
                      onSome: target => holds(ref.entity, target, new Set([...seen, key])),
                    })
                  },
                }),
              policy.operators,
            )
          }
          return Object.assign(
            (
              entity: string,
              values: Readonly<Record<string, unknown>>,
              members: ReadonlyArray<string> = [],
            ) =>
              holds(entity, values, new Set()) &&
              linkRules(entity, members).every(({ condition }) =>
                Condition.holds(
                  condition,
                  StoredRow.whole(values, Condition.members(condition)),
                  input,
                  // Only a row's Read may inherit.
                  () => false,
                  policy.operators,
                ),
              ),
            {
              everyRowOf: (entity: string, members: ReadonlyArray<string> = []) =>
                [
                  conditions.get(entity) ?? Condition.always,
                  ...linkRules(entity, members).map(({ condition }) => condition),
                ].every(({ _tag }) => _tag === 'Always'),
            },
          )
        },
      ),
    policy,
    readingOneRow(entities),
  ),
  filter: Object.fromEntries(
    entities.map(entity => [entity.name, filter(entity, policy)] as const),
  ),
})

/**
 * `writer` with `entity`'s write rules checked before each write lands, for
 * `RemoteServer.write`. An update or a delete reads the row first under
 * the writer's own `read` (its Source's read rule): a row the writer may not
 * see is refused as one that is not there, and a delete of it changes
 * nothing. Then the row's rule for the command must hold over the row, each
 * member it sets must allow setting it, and each relation it points
 * elsewhere must allow the unlink and the link. An update's row rule holds
 * over the row as it would be after it too, so a write cannot move a row out
 * of its writer's reach. Each of its member and `Link` rules holds over the
 * row after with that one change undone (that member's value, or where that
 * relation pointed, as before): the change must be allowed given everything
 * else the write does, so one write cannot set together what each change
 * alone would be refused, while a rule reading its own member ("only while
 * a draft") still allows the change. An increment or a computed assignment
 * to a member is that member's own change. An `Unlink` rule holds over the
 * row before alone. A create's rules hold over the values it proposes, where a field the
 * create leaves unset matches no guard, not even one for an empty value. A refusal is
 * `Forbidden`, with the sentence an `explain` gave, or `Unauthenticated` for a
 * visitor; the write never runs.
 *
 * What the Entity sets from the write's context (`Entity.sets`: who asks,
 * when) reaches a create or an update already set by `RemoteServer.write`,
 * so a rule over it holds of the creator. A member rule over such a member
 * judges the server's value like any other: declare none there.
 *
 * `revision` names a field stored as a number, which the writer moves on by
 * one with each write it lands. An update or a delete then lands only on the
 * revision its rules were decided over (the writer's `expect`), so a change
 * between the check and the write is never written over; it is decided
 * again against the row as it now is, up to three times. A change that does
 * not move the revision (a handler's, `applyEdits`', raw SQL) is not seen.
 * Without `revision`, none is, and `validate` warns of an update, or a delete
 * of an Entity the server updates (an insert has no row). An input that expects a
 * revision the row read is not at is a `Conflict`, decided before any rule;
 * an input may expect only the field the writer pins.
 *
 * A delete that cascades (`Relation.one(…, { onDelete: 'cascade' })`) holds
 * each row it takes to that row's own `Delete` rule, for the same person, in
 * the statement that deletes (#348): one refused, and the whole delete is
 * `Forbidden`, naming the Entity, and nothing is removed. A relation declared
 * `authorizedBy: 'parent'` lets whoever may delete the row take the rows
 * pointing at it through that relation unjudged. The rules of an Entity
 * taken under its own are read from its guarded descriptor, given as
 * `children`; one missing is refused where the writer is made.
 *
 * An Update or Delete rule that reads another row (a path, an exists), and
 * each such rule of a row a delete takes or unlinks, decides from a row a
 * concurrent write can change. Where the writer does not itself keep it true
 * until the write commits (`mayLapse`), it is held to its writer's store as a
 * data rule over other rows is (`needs`): `RemoteServer.write` refuses the
 * write on a store that does not run the writers under one parent one at a time
 * (Postgres at read committed with no parent lock), naming the guard. SQLite
 * and D1 hold it, since the writer judges it in the statement that writes.
 *
 * ```ts
 * RemoteServer.write(EditTodo, GuardServer.writer(Todo, Policy, writer(Db.Todo)))
 * GuardServer.writer(Post, Policy, writer(Db.Post), { children: [Like] })
 * ```
 */
export const writer = <E extends AnyEntity, User, R, RW>(
  entity: E,
  policy: Policy<User, R>,
  writer: EntityWriter<Option.Option<User>, RW>,
  options: {
    readonly revision?: keyof E['fields'] & string
    /**
     * The guarded descriptor of each Entity a delete takes rows of under
     * their own `Delete` rule (`authorizedBy: 'child'`), whose rules judge them.
     */
    readonly children?: ReadonlyArray<AnyEntity>
  } = {},
): EntityWriter<Option.Option<User>, R | RW> => {
  const revision = options.revision
  if (revision !== undefined) {
    const field = Object.hasOwn(entity.fields, revision)
      ? (entity.fields as Readonly<Record<string, { readonly schema: Schema.Top }>>)[revision]
      : undefined
    if (field === undefined) {
      throw new Error(
        `[foldkit-guard] GuardServer.writer: ${entity.name} has no field "${revision}" for its revision`,
      )
    }
    // The writer moves it on by one in the statement it writes with, so it is stored as a number.
    if (!SchemaAST.isNumber(Schema.toEncoded(field.schema).ast)) {
      throw new Error(
        `[foldkit-guard] GuardServer.writer: ${entity.name}'s revision "${revision}" is not stored as a number`,
      )
    }
  }
  if (writer.entity !== entity.name) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: ${entity.name}'s rules over a writer for ${writer.entity}`,
    )
  }
  const read = writer.read
  if (read === undefined) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: ${entity.name}'s writer reads no row as its writer may see it; bind it with a visible rule (GuardDrizzle.visible)`,
    )
  }
  if (writer.judges !== true) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: ${entity.name}'s writer does not read the row as stored, which its rules are judged over; answer EntityRecord.stored from its read and say so (EntityWriter.judges)`,
    )
  }
  // A rule reading another row is judged in the statement that writes: the writer must.
  const reaching = Option.match(enforced(entity), {
    onNone: () => [],
    onSome: attachment => [
      ...new Set([...reachingRules(attachment, 'Update'), ...reachingRules(attachment, 'Delete')]),
    ],
  })
  if (reaching.length > 0 && writer.requires !== 'before-and-after') {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: ${entity.name}'s ${reaching.join(', ')} reads another row, which only a writer judging rules where it writes, before and after, can hold it to (foldkit-remote-drizzle's writer); this writer does not`,
    )
  }
  ;(options.children ?? []).forEach(enforced)
  const judging = cascadeJudges(entity, options.children ?? [])
  if (judging.length > 0 && (writer.requires !== 'before-and-after' || writer.cascades !== true)) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: a delete of ${entity.name} takes ${judging.map(child => child.name).join(', ')} rows under their own Delete rule, which only a writer judging rules in its statement and removing what cascades can hold it to (foldkit-remote-drizzle's writer); this writer does not`,
    )
  }
  const clearJudging = clearJudges(entity, options.children ?? [])
  if (
    clearJudging.length > 0 &&
    (writer.requires !== 'before-and-after' || writer.clears !== true)
  ) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: a delete of ${entity.name} clears links of ${clearJudging.map(({ child }) => child.name).join(', ')} rows under their own Update rules, which only a writer judging rules in its statement and clearing links can hold it to (foldkit-remote-drizzle's writer); this writer does not`,
    )
  }
  const held = [
    ...(['Update', 'Delete'] as const).map(interaction => ({ of: entity, interaction })),
    ...judging.map(of => ({ of, interaction: 'Delete' as const })),
    ...clearJudging.map(({ child }) => ({ of: child, interaction: 'Update' as const })),
  ]
  const unheld = held.flatMap(({ of, interaction }) =>
    Option.match(enforced(of), {
      onNone: () => [],
      onSome: attachment =>
        reachingGuards(attachment, interaction).flatMap(
          guard =>
            writer.refusesRule?.({ name: `${of.name}.${guard.name}`, body: guard.query }) ?? [],
        ),
    }),
  )
  if (unheld.length > 0) {
    throw new Error(
      `[foldkit-guard] GuardServer.writer: ${entity.name}'s writer cannot hold a row to its rules: ${[...new Set(unheld)].join('; ')}`,
    )
  }
  // A rule reading another row decides from a row a concurrent write can change. Where the
  // writer does not keep it true until the write commits (`mayLapse`), its store must run
  // the writers under that row's parent one at a time, as for a data rule. Each is handed to
  // the writer as `requires`; where the writer says it judges what it is handed in its
  // statement, that is enough on D1.
  const judged = writer.judgesInStatement === true ? 'in-statement' : 'read-first'
  const overOthers = (
    of: AnyEntity,
    interaction: 'Update' | 'Delete',
    write: 'update' | 'delete',
  ) =>
    Option.match(enforced(of), {
      onNone: () => [],
      onSome: attachment =>
        reachingGuards(attachment, interaction).flatMap(({ name, query }) => {
          const lapses = writer.mayLapse?.(query, write) ?? [
            'it reads another row, which a concurrent write can change',
          ]
          return lapses.map((because): StoreRequirement => ({
            rule: `guard "${name}" (${of.name}'s ${interaction} rule)`,
            needs: 'parent-serialized',
            because,
            judged,
          }))
        }),
    })
  const updating = overOthers(entity, 'Update', 'update')
  const deleting = [
    ...overOthers(entity, 'Delete', 'delete'),
    ...judging.flatMap(child => overOthers(child, 'Delete', 'delete')),
    // An update of the child, and the delete's statement all the same.
    ...clearJudging.flatMap(({ child }) => overOthers(child, 'Update', 'delete')),
  ]
  const used = new Set([
    ...judging.map(child => child.identity.token),
    ...clearJudging.map(({ child }) => child.identity.token),
  ])
  const unused = (options.children ?? []).filter(child => !used.has(child.identity.token))
  if (unused.length > 0)
    throw new Error(
      `[foldkit-guard] GuardServer.writer: a delete of ${entity.name} takes no ${unused.map(child => child.name).join(', ')} rows under their own Delete rule, and clears no link of theirs under their own Update rules, so children has nothing to judge them by`,
    )
  /**
   * The row rule over `values` as far as one row decides it: refused where it
   * fails, and otherwise what the writer's statement must still judge.
   */
  const rowRule = (
    rule: RowRule,
    row: StoredRow,
    principal: Option.Option<User>,
  ): Effect.Effect<Option.Option<WriteRequirement>, RemoteForbidden> => {
    const left = Condition.residual(
      rule.condition,
      row,
      policy.inputOf(principal),
      policy.operators,
    )
    const deny = saying(rule, row)
    return Match.valueTags(left, {
      Always: () => Effect.succeed(Option.none()),
      Never: () => Effect.fail(refused(deny)),
      Row: () => Effect.succeed(Option.some(required(left, deny, principal))),
      Inherit: () => Effect.succeed(Option.some(required(left, deny, principal))),
      And: () => Effect.succeed(Option.some(required(left, deny, principal))),
      Or: () => Effect.succeed(Option.some(required(left, deny, principal))),
    })
  }
  const required = (
    left: Condition,
    deny: Deny,
    principal: Option.Option<User>,
  ): WriteRequirement => ({
    holds: requirementOf(left, policy.inputOf(principal)),
    reason: explained(deny),
  })
  const holds = (
    rule: { readonly condition: Condition },
    row: StoredRow,
    principal: Option.Option<User>,
  ) =>
    Condition.holds(rule.condition, row, policy.inputOf(principal), () => false, policy.operators)
  /** Fails with the first rule of `rules` that does not hold over `row`. */
  const require = (
    rules: ReadonlyArray<{ readonly condition: Condition; readonly deny: Deny }>,
    row: StoredRow,
    principal: Option.Option<User>,
  ) =>
    Option.match(Option.fromUndefinedOr(rules.find(rule => !holds(rule, row, principal))), {
      onNone: () => Effect.void,
      onSome: rule => Effect.fail(refused(saying(rule, row))),
    })
  const attachment = enforced(entity)
  type Links = Readonly<
    Record<string, Option.Option<{ readonly entity: string; readonly id: string }>>
  >
  const linkKeys = (links: Links) =>
    Object.fromEntries(Object.entries(links).map(([relation, link]) => [relation, linkKey(link)]))
  // A value stored once has every rule of each of its names, whichever a write uses.
  const shared = writer.sharedMembers?.(entity.name) ?? []
  const named = memberNames(shared)
  const throughout = underEachName(shared, holdsOf(entity), 'key')
  /**
   * The rules of all a write to the members `written` changes: of each field, and
   * of each relation, for unlinking and for linking a row.
   */
  const changing = (
    principal: Option.Option<User>,
    written: ReadonlySet<string>,
    interaction: 'Create' | 'Update',
  ) => {
    const names = named.all(written)
    const asked = askedThrough(entity, named, written)
    return Effect.all({
      members: Effect.map(
        policy.writeMembers(
          entity,
          principal,
          names.filter(name => !Object.hasOwn(entity.relations, name)),
          interaction,
        ),
        rules => rules.map(rule => asked(rule, rule.member)),
      ),
      relating: Effect.forEach(
        names.filter(name => Object.hasOwn(entity.relations, name)),
        relation =>
          Effect.map(
            Effect.all([
              policy.linkable(entity, principal, relation, 'Unlink'),
              policy.linkable(entity, principal, relation, 'Link'),
            ]),
            ([unlink, link]) => ({
              relation,
              unlink: Option.map(unlink, rule => asked(rule, relation)),
              link: Option.map(link, rule => asked(rule, relation)),
            }),
          ),
      ),
    })
  }
  /**
   * The rules a change from what each relation was linked to, to what it points
   * at `after`, must meet; none `before` is a create, which unlinks nothing.
   * `before` is the row as stored, so a link to a row hidden from its writer
   * is unlinked by the rules as any other is.
   */
  const linking = (
    rules: ReadonlyArray<{
      readonly relation: string
      readonly unlink: Option.Option<RowRule>
      readonly link: Option.Option<RowRule>
    }>,
    before: Option.Option<StoredRow>,
    after: StoredRow,
  ): ReadonlyArray<RowRule> =>
    rules.flatMap(({ relation, unlink, link }) => {
      const now = after.get(relation) ?? null
      return Option.match(before, {
        onNone: () => (now === null ? [] : Option.toArray(link)),
        onSome: row => {
          const was = row.get(relation) ?? null
          if (was === now) return []
          return [
            // That an unlink of a link they are not shown was asked for would tell of it.
            ...(was === null
              ? []
              : Option.toArray(unlink).map(rule =>
                  row.unsure(relation) ? unexplained(rule) : rule,
                )),
            ...(now === null ? [] : Option.toArray(link)),
          ]
        },
      })
    })
  const ruleOf = (
    rules: ReadonlyArray<{
      readonly unlink: Option.Option<RowRule>
      readonly link: Option.Option<RowRule>
    }>,
  ) => rules.flatMap(({ unlink, link }) => [...Option.toArray(unlink), ...Option.toArray(link)])
  /** The row a write is decided over, as stored, where its writer may see it at all. */
  const storedRow = (
    { id, principal }: { readonly id: string; readonly principal: Option.Option<User> },
    rules: ReadonlyArray<{ readonly condition: Condition }>,
    more: ReadonlyArray<string>,
  ) =>
    Effect.flatMap(
      read({
        id,
        fields: ['id'],
        judged: [
          ...new Set([...more, ...rules.flatMap(({ condition }) => Condition.members(condition))]),
        ],
        principal,
      }),
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: ({ stored }) =>
          stored === undefined
            ? Effect.fail(
                new RemoteServerError({
                  message: `${entity.name}'s writer answered a row without what is stored of it, so its rules could not be judged`,
                }),
              )
            : Effect.succeedSome(stored),
      }),
    )
  type Expect = Option.Option<{ readonly field: string; readonly revision: unknown }>
  /** The fields that say which version of the row was read: the revision, and the input's. */
  const versionFields = (expect: Expect) => [
    ...(revision === undefined ? [] : [revision]),
    ...Option.match(expect, { onNone: () => [], onSome: ({ field }) => [field] }),
  ]
  /** Whether the row read is not at the revision the input expects. */
  const moved = (expect: Expect, before: StoredRow) =>
    Option.exists(expect, ({ field, revision }) => !StoredRow.same(before.get(field), revision))
  /** The write held to the row its rules were decided over, where there is a revision. */
  const pin = (expect: Expect, before: StoredRow): Expect =>
    revision === undefined
      ? expect
      : Option.some({ field: revision, revision: before.get(revision) })
  /**
   * `attempt` run again while its pinned write misses: the row moved after it
   * was read, so it is decided again over the row as it now is. A write the
   * input pinned misses as a conflict, and is not run again.
   */
  const pinned = <A, E, RA>(
    id: string,
    expect: Expect,
    missed: (outcome: A) => boolean,
    attempt: () => Effect.Effect<A, E, RA>,
  ): Effect.Effect<A, E | RemoteServerError, RA> => {
    if (revision === undefined) return attempt()
    if (Option.isSome(expect)) {
      // The pin is the one revision the write moves on; another would stand still.
      return expect.value.field === revision
        ? attempt()
        : Effect.fail(
            new RemoteServerError({
              message: `${entity.name}'s input expects "${expect.value.field}", but its writer pins "${revision}"`,
            }),
          )
    }
    const loop = (left: number): Effect.Effect<A, E | RemoteServerError, RA> =>
      Effect.flatMap(attempt(), outcome =>
        !missed(outcome)
          ? Effect.succeed(outcome)
          : left > 1
            ? loop(left - 1)
            : Effect.fail(
                new RemoteServerError({
                  message: `${entity.name} ${id} changed while it was written`,
                }),
              ),
      )
    return loop(3)
  }
  const hiddenByBody = new WeakMap<AnyQuery, ReadonlyArray<string>>()
  // An invariant reading a member a Read rule hides is still enforced, but named to no
  // one: which one failed, and where, would say what that member holds. So is a write's
  // postcondition reading one, which only the write carrying it names.
  const readsRuled = (held: Invariant): boolean =>
    Option.exists(attachment, ruled =>
      [...held.before, ...held.after].some(key => valueRuled(ruled, named, key)),
    )
  const unnamed = new Set(
    Entity.invariants(entity)
      .filter(readsRuled)
      .map(held => held.id),
  )
  const told =
    (ensures: Invariant | undefined) =>
    <E>(error: E | RemoteInvalid): E | RemoteInvalid =>
      error instanceof RemoteInvalid &&
      Option.exists(
        error.rule,
        rule =>
          unnamed.has(rule) ||
          (ensures !== undefined && rule === ensures.id && readsRuled(ensures)),
      )
        ? RemoteServer.invalid('The row would be invalid')
        : error
  /**
   * Fails a write whose `when` reads, whose `expect` names, or whose
   * computed assignment reads, a member with a Read rule: Unmet or written,
   * Conflict or not, and the computed value answered, would answer for it.
   * `validate` refuses the same at startup; this holds where it was not run.
   */
  const discloses = (
    expect: Expect,
    when: Option.Option<WriteWhen>,
    assignments: UpdateContext['assignments'] = {},
  ): Effect.Effect<void, RemoteServerError> =>
    Option.match(attachment, {
      onNone: () => Effect.void,
      onSome: ruled => {
        const read = Option.match(when, {
          onNone: () => [],
          onSome: ({ body }) => {
            const known = hiddenByBody.get(body)
            if (known !== undefined) return known
            const hidden = hiddenOf(ruled, named, Query.dependencies(body).predicate)
            hiddenByBody.set(body, hidden)
            return hidden
          },
        })
        const expected = Option.match(expect, {
          onNone: () => [],
          onSome: ({ field }) => (valueRuled(ruled, named, field) ? [field] : []),
        })
        const computed = Write.boundReads({ increments: {}, assignments }).filter(field =>
          valueRuled(ruled, named, field),
        )
        const hidden = [...new Set([...read, ...expected, ...computed])]
        return hidden.length === 0
          ? Effect.void
          : Effect.fail(
              new RemoteServerError({
                message: `${entity.name}'s write reads ${hidden.join(', ')}, which a Read rule hides from its writer`,
              }),
            )
      },
    })
  /**
   * The answer the writer's ledger holds for this operation, as `answered`
   * makes it, or else `write`: a retry of a write that landed is answered as
   * it landed, not decided again over a row, or a time, that has moved since.
   */
  const answeredOr = <A, E, RA>(
    context: {
      readonly id: string
      readonly operation: Option.Option<string>
      readonly request: string
      readonly principal: Option.Option<User>
    },
    answered: (answer: Readonly<Record<string, unknown>>) => A,
    write: () => Effect.Effect<A, E, RA>,
  ) => {
    const recorded = writer.recorded
    if (recorded === undefined || Option.isNone(context.operation)) return write()
    return Effect.flatMap(
      recorded({
        operation: context.operation.value,
        request: context.request,
        id: context.id,
        principal: context.principal,
      }),
      Option.match({ onSome: answer => Effect.succeed(answered(answer)), onNone: write }),
    )
  }
  // What an answer shows: the row as the writer may see it, members ruled.
  const memberRead = filter(entity, policy)
  // An update, step by step: admitted for what it declares, its rules chosen, the
  // row they read read, the rules decided over it as it is and as it would be, then
  // written pinned to that row. Each step refuses before the next can speak.
  type UpdateContext = Parameters<EntityWriter<Option.Option<User>, RW>['update']>[0]
  type InsertContext = Parameters<EntityWriter<Option.Option<User>, RW>['insert']>[0]
  type DeleteContext = Parameters<EntityWriter<Option.Option<User>, RW>['delete']>[0]
  interface UpdateRules extends Effect.Success<ReturnType<typeof changing>> {
    readonly row: RowRule
  }
  const movedBy = ({ increments, assignments }: UpdateContext) => [
    ...Object.keys(increments),
    ...Object.keys(assignments),
  ]
  /** Refused before any rule, for what the write declares rather than what the row holds. */
  const admitUpdate = (context: UpdateContext): Effect.Effect<void, RemoteServerError> =>
    Effect.andThen(discloses(context.expect, context.when, context.assignments), () =>
      // The rules judge a sum over the row read: unpinned, that is not the row written.
      Object.keys(context.increments).length + Object.keys(context.assignments).length > 0 &&
      Option.isNone(context.expect) &&
      revision === undefined
        ? Effect.fail(
            new RemoteServerError({
              message: `${entity.name}'s write moves a field and expects no revision, and its writer pins none, so its rules would judge a value over a row that may move; give the writer a revision`,
            }),
          )
        : Effect.void,
    )
  /** The rules an update must meet: the row's, each member it sets, each relation it points. */
  const updateRules = (context: UpdateContext): Effect.Effect<UpdateRules, never, R> =>
    Effect.gen(function* () {
      const row = yield* policy.writable(entity, context.principal, 'Update')
      // A field moved or computed is set as surely as a written one: its Update rule holds.
      const written = new Set([
        ...Object.keys(context.values),
        ...movedBy(context),
        ...Object.keys(context.links),
      ])
      return { row, ...(yield* changing(context.principal, written, 'Update')) }
    })
  /**
   * The row, with every member the rules and the version read, and those the
   * write's amounts and assignments read to work out the row it leaves.
   */
  const readBefore = (context: UpdateContext, rules: UpdateRules) =>
    storedRow(
      context,
      [rules.row, ...rules.members, ...ruleOf(rules.relating)],
      [
        ...rules.relating.map(({ relation }) => relation),
        ...versionFields(context.expect),
        ...Write.boundReads(context),
      ],
    )
  /**
   * The memory table the row a write leaves is worked out by: the writer's,
   * so the rules judge the value its statement writes, else the policy's.
   */
  const computing = writer.operators ?? policy.operators
  /**
   * The row `context` would leave `before` as. An operator's refusal (text
   * holding NUL, an implementation that throws) is a server error, as the
   * writer answers what it cannot compile: reported here (`ComputeRefused`),
   * and never sent, since an implementation's own message may say anything.
   * So is a field it cannot
   * work out at all: judging its old value would let a rule over it pass.
   */
  const leaves = (
    before: StoredRow,
    context: UpdateContext,
  ): Effect.Effect<StoredRow, RemoteServerError | RemoteInvalid> =>
    Effect.suspend((): Effect.Effect<StoredRow, RemoteServerError | RemoteInvalid> => {
      const unworkable = Effect.fail(
        new RemoteServerError({
          message: `${entity.name}'s write could not be worked out to judge its rules`,
        }),
      )
      try {
        let unknown: ReadonlyArray<string> = []
        const left = before.worked(values => {
          const applied = Write.apply(values, context, { operators: computing })
          unknown = applied.unknown
          return applied.row
        })
        return unknown.length === 0 ? Effect.succeed(left) : unworkable
      } catch (error) {
        if (error instanceof OutOfRangeError)
          return Effect.fail(RemoteServer.unstorable(entity.name, context.id, error.field))
        if (!(error instanceof QueryEvaluateError)) throw error
        return Diagnostics.report(computeRefused(entity.name, error)).pipe(
          Effect.andThen(unworkable),
        )
      }
    })
  /** The rules, over the row as it is and as the write would leave it. */
  const decideUpdate = Effect.fnUntraced(function* (
    context: UpdateContext,
    rules: UpdateRules,
    before: StoredRow,
  ) {
    const { principal } = context
    const was = Option.some(before)
    const set = StoredRow.of(throughout({ ...context.values, ...linkKeys(context.links) }))
    // Where a link moved by an increment or a computation leads is known once it is worked out.
    const pointed = rules.relating.filter(({ relation }) => set.has(relation))
    const moving = rules.relating.filter(({ relation }) => !set.has(relation))
    // The rules over the row as stored refuse first: a writer they refuse learns
    // nothing of what its input would compute. What the row alone cannot decide
    // of its own rule is the statement's to judge, over the row it writes.
    const requires = yield* rowRule(rules.row, before, principal)
    yield* require([...rules.members, ...linking(pointed, was, set)], before, principal)
    // What the writer will store, over the row read, which the pin keeps as the row
    // written: `Write.apply`'s, as the writer works it out.
    const left = yield* leaves(before, context)
    const after = left.with(
      throughout({
        ...Object.fromEntries(movedBy(context).map(field => [field, left.get(field)])),
        ...context.values,
        ...linkKeys(context.links),
      }),
    )
    yield* require(linking(moving, was, after), before, principal)
    // Over the row it leaves, what one row cannot decide is the writer's too, to judge
    // once it has written: the rule may come back to this row by another, and must find
    // it as the write left it.
    const leaving = yield* rowRule(rules.row, after, principal)
    // Each member's rule and each link's also over the row it leaves with that one
    // change undone: may it change, given all else the write does. Over the row before
    // alone, one write could set together what each change alone may not; over the
    // whole row after, "only while a draft" would refuse leaving the draft. An unlink is
    // of the row before, which the row after no longer points from.
    const without = (member: string) =>
      named.all([member]).reduce((row, name) => row.withFrom(before, name), after)
    const undone = [
      ...rules.members.map(rule => ({ rule, key: rule.member })),
      ...rules.relating.flatMap(rule =>
        linking([{ ...rule, unlink: Option.none() }], was, after).map(link => ({
          rule: link,
          key: rule.relation,
        })),
      ),
    ]
    yield* Effect.forEach(undone, ({ rule, key }) => require([rule], without(key), principal), {
      discard: true,
    })
    return { before: requires, after: leaving } satisfies UpdateRequirement
  })
  const updateAttempt = Effect.fnUntraced(function* (context: UpdateContext) {
    const rules = yield* updateRules(context)
    const current = yield* readBefore(context, rules)
    if (Option.isNone(current)) return yield* Effect.fail(refused(rules.row.deny))
    if (moved(context.expect, current.value)) return Option.none()
    const requires = yield* decideUpdate(context, rules, current.value)
    return yield* writer.update({
      ...context,
      expect: pin(context.expect, current.value),
      ...(Option.isNone(requires.before) && Option.isNone(requires.after) ? {} : { requires }),
    })
  })
  const insertAttempt = Effect.fnUntraced(function* (context: InsertContext) {
    const { principal, values, links } = context
    const row = yield* policy.writable(entity, principal, 'Create')
    const given = { ...values, id: context.id, ...linkKeys(links) }
    const { members, relating } = yield* changing(principal, new Set(Object.keys(given)), 'Create')
    const proposed = StoredRow.of(throughout(given))
    const rules = [row, ...members, ...linking(relating, Option.none(), proposed)]
    const ruled = rules.flatMap(({ condition }) => Condition.members(condition))
    const unset = new Set(ruled.filter(field => !proposed.has(field)))
    yield* require(rules.map(rule => ({
      ...rule,
      condition: Condition.unsetting(rule.condition, unset),
    })), proposed, principal)
    return yield* Effect.mapError(writer.insert(context), told(context.ensures))
  })
  const clearRequirement = Effect.fnUntraced(function* (
    principal: Option.Option<User>,
    { child, relations }: (typeof clearJudging)[number],
  ) {
    const row = yield* policy.writable(child, principal, 'Update')
    // A link cleared is written, under each name its column has.
    const ofChild = memberNames(writer.sharedMembers?.(child.name))
    const names = ofChild.all(relations)
    const asked = askedThrough(child, ofChild, new Set(relations))
    const linked = (name: string) => Object.hasOwn(child.relations, name)
    const links = yield* Effect.forEach(names.filter(linked), relation =>
      Effect.map(
        policy.linkable(child, principal, relation, 'Unlink'),
        Option.map(rule => asked(rule, relation)),
      ),
    )
    const members = yield* policy.writeMembers(
      child,
      principal,
      names.filter(name => !linked(name)),
      'Update',
    )
    const unlinks = [...links, ...members.map(rule => Option.some(asked(rule, rule.member)))]
    const all = (rules: ReadonlyArray<typeof row>): Option.Option<WriteRequirement> => {
      // A rule that lets anybody asks nothing of the row, and so no statement.
      const each = rules
        .filter(rule => !Option.contains(Condition.decided(rule.condition), true))
        .map(rule => required(rule.condition, rule.deny, principal))
      return each.length === 0
        ? Option.none()
        : Option.some({
            holds: RowRequirement.All({ of: each.map(({ holds }) => holds) }),
            reason: Option.firstSomeOf(each.map(({ reason }) => reason)),
          })
    }
    // As of an update: unlinking is judged of the row as it is, its Update rule of both. A
    // field's is of the row as it is, and of the row left with its own change undone.
    const kept = members.flatMap(rule =>
      ofChild
        .all([rule.member])
        .filter(name => relations.includes(name))
        .flatMap(relation =>
          Option.toArray(
            Option.map(all([asked(rule, rule.member)]), requires => ({ relation, requires })),
          ),
        ),
    )
    return {
      entity: child.name,
      requires: { before: all([row, ...unlinks.flatMap(Option.toArray)]), after: all([row]) },
      ...(kept.length === 0 ? {} : { kept }),
    } satisfies ClearRequirement
  })
  const deleteAttempt = Effect.fnUntraced(function* (context: DeleteContext) {
    const row = yield* policy.writable(entity, context.principal, 'Delete')
    const current = yield* storedRow(context, [row], versionFields(context.expect))
    // Hidden or gone, the writer sees no row: there is nothing of theirs to delete.
    if (Option.isNone(current)) return DeleteOutcome.Absent()
    if (moved(context.expect, current.value)) return DeleteOutcome.Moved()
    const requires = yield* rowRule(row, current.value, context.principal)
    // Each row the cascade takes under its own rule, judged by the writer over the
    // rows as they are when it deletes, before it removes any.
    const cascading = yield* Effect.forEach(judging, child =>
      Effect.map(
        policy.writable(child, context.principal, 'Delete'),
        ({ condition, deny }): CascadeRequirement => ({
          entity: child.name,
          requires: required(condition, deny, context.principal),
        }),
      ),
    )
    // Each row whose link the delete clears, judged as an update unlinking it is:
    // the row's Update rule and the relation's Unlink rule, both of them.
    const clearing = yield* Effect.forEach(clearJudging, entry =>
      clearRequirement(context.principal, entry),
    )
    return yield* writer.delete({
      ...context,
      expect: pin(context.expect, current.value),
      ...Option.match(requires, {
        onNone: () => ({}),
        onSome: held => ({ requires: held }),
      }),
      ...(judging.length === 0 ? {} : { cascading }),
      ...(clearJudging.length === 0 ? {} : { clearing }),
    })
  })
  const guarded: EntityWriter<Option.Option<User>, R | RW> = {
    entity: writer.entity,
    // The precondition is the writer's to check, in the statement that writes.
    ...(writer.preconditions === true ? { preconditions: true } : {}),
    ...(writer.increments === true ? { increments: true } : {}),
    ...(writer.assignments === true ? { assignments: true } : {}),
    // With a revision every update lands over the row its rules read. Without one an
    // unpinned move is refused, so what the writer would say commutes is not passed on.
    ...(revision === undefined ? {} : { pins: true }),
    // Every update it lets through expects the revision it pins, which the writer moves on.
    revision: revision ?? writer.revision,
    ...(writer.ledger === true ? { ledger: true } : {}),
    // Invariants are the writer's to judge, over the row its statement writes.
    ...(writer.invariants === undefined ? {} : { invariants: writer.invariants }),
    // So is a write's postcondition, which reaches the writer in the context it is handed.
    ...(writer.postconditions === true ? { postconditions: true } : {}),
    // The rows a delete takes with it are the writer's to remove; the guard judges the row named.
    ...(writer.cascades === true ? { cascades: true } : {}),
    // So is refusing a row still pointed at, which only someone the rules let delete it learns.
    ...(writer.restricts === true ? { restricts: true } : {}),
    // So is clearing a link to it; the guard hands over each such row's Update rules.
    ...(writer.clears === true ? { clears: true } : {}),
    // So is refusing a link to a row that is gone, and saying where a foreign key holds one.
    ...(writer.checksTargets === true ? { checksTargets: true } : {}),
    ...(writer.foreignKey === undefined ? {} : { foreignKey: writer.foreignKey }),
    // Which members share a column is its store's to say too.
    ...(writer.sharedMembers === undefined ? {} : { sharedMembers: writer.sharedMembers }),
    // What its store guarantees of concurrent writes is the writer's to say.
    store: writer.store,
    // So is where it judges the rules a write declares, which the guard hands on.
    ...(writer.judgesInStatement === true ? { judgesInStatement: true } : {}),
    // What the guard's own rules over other rows need of that store, with the writer's.
    needs: write => [
      ...(writer.needs?.(write) ?? []),
      ...Match.value(write).pipe(
        Match.tagsExhaustive({
          Insert: () => [],
          Update: () => updating,
          Delete: () => deleting,
        }),
      ),
    ],
    // What the store refuses, the store knows: the guard drops none of its reasons. It
    // adds one: its rules judge the row the write leaves, worked out by the policy's
    // table, so an assignment that table cannot run would be judged as its old value.
    refuses: write => [
      ...(writer.refuses?.(write) ?? []),
      ...write.assignments.flatMap(({ field, expr }) =>
        Expr.unsupported([expr], { operations: supported, operators: computing }).map(
          missing =>
            `its assignment to "${field.key}" calls ${missing}, which the guard cannot work out`,
        ),
      ),
      // Refused per request too (`admitUpdate`), for a caller that registers none.
      ...((write.increments.length > 0 || write.assignments.length > 0) &&
      write.expect === undefined &&
      revision === undefined
        ? [
            'it moves a field and expects no revision, and the guarded writer pins none, so its rules would judge a value over a row that may move; give the writer a revision',
          ]
        : []),
    ],
    ...(writer.recorded === undefined ? {} : { recorded: writer.recorded }),
    // A row's links as stored are for a live hub, whose subscribers each read under their own rules.
    ...(writer.linked === undefined ? {} : { linked: writer.linked }),
    read: ({ id, fields, principal }) =>
      Effect.map(
        seenRow(
          { filter: memberRead, sharedMembers: shared },
          asked => read({ id, ...asked, principal }),
          principal,
          fields,
        ),
        Option.map(values => ({ id, values })),
      ),
    update: context =>
      Effect.mapError(
        Effect.andThen(admitUpdate(context), () =>
          answeredOr(context, Option.some, () =>
            pinned(context.id, context.expect, Option.isNone, () => updateAttempt(context)),
          ),
        ),
        told(context.ensures),
      ),
    insert: context => answeredOr(context, identity, () => insertAttempt(context)),
    delete: context =>
      Effect.andThen(discloses(context.expect, context.when), () =>
        pinned(context.id, context.expect, DeleteOutcome.$is('Moved'), () =>
          deleteAttempt(context),
        ),
      ),
  }
  const asked: EntityWriter<Option.Option<User>, R | RW> = {
    ...guarded,
    update: context => signInFirst(context.principal, guarded.update(context)),
    insert: context => signInFirst(context.principal, guarded.insert(context)),
    delete: context => signInFirst(context.principal, guarded.delete(context)),
  }
  pins.set(asked, Option.fromUndefinedOr(revision))
  oneValues.set(
    asked,
    new Map([
      ...clearJudging.map(
        ({ child }) => [child.name, writer.sharedMembers?.(child.name) ?? []] as const,
      ),
      [entity.name, shared],
    ]),
  )
  return writeRules.add(asked, policy, [entity])
}

/**
 * A handler's Source (`RemoteServer.mutation`'s) with `entity`'s rule for
 * `interaction` checked before it runs. The row the input names (`id`) is
 * read through `source`, which must apply the Entity's Read rules, and the
 * rule must hold over it; a row its writer may not see is refused. With no
 * `id` (a create), the rule must hold of who is asking alone, a field it
 * reads matching no guard. `run` is given the row as read: its fields the
 * rule reads, its `id`, and `fields`. A refusal is `Forbidden`, or
 * `Unauthenticated` for a visitor; `run` never runs. What `run` writes is its own: check members it sets there. Each
 * row of `entity` its answer carries is read back through `source`, so the
 * answer shows its writer only what they may see, a row it hid from them
 * as deleted.
 *
 * A rule for `interaction` that reads another row (a path, an exists) is
 * refused here, where the handler is made: this check reads one row and
 * runs no statement. A declared write through `GuardServer.writer` is held
 * to such a rule.
 *
 * ```ts
 * GuardServer.mutation(ArchiveTodo, {
 *   entity: Todo, policy: Policy, interaction: Archive.key,
 *   id: input => input.id, source: source(Db.Todo),
 * }, ({ input, row }) => …)
 * ```
 */
export const mutation = <User, R, RS, RM, Name extends string, Input, Output, Refused>(
  mutation: MutationDescriptor<Name, Input, Output, Refused>,
  guard: {
    readonly entity: AnyEntity
    readonly policy: Policy<User, R>
    readonly interaction: 'Create' | 'Update' | 'Delete' | InteractionKey
    /**
     * The row the input acts on; none for a create. An input whose id may be
     * absent (`Option`, as one editor's for create and edit) creates when it
     * is, checked against `Create`.
     */
    readonly id?: ((input: Input) => string | Option.Option<string>) | undefined
    /** Reads the row as its writer may see it: the Entity's guarded Source. */
    readonly source: EntitySource<Option.Option<User>, RS>
    /** More of the row for `run`, beside what the rule reads. */
    readonly fields?: ReadonlyArray<string> | undefined
  },
  run: (context: {
    readonly input: Input
    readonly principal: Option.Option<User>
    readonly requestId: string
    readonly row: Option.Option<Readonly<Record<string, unknown>>>
  }) => Effect.Effect<
    MutationOutcome<Output>,
    RemoteServerError | MutationRefused | RemoteForbidden,
    RM
  >,
): MutationSource<Option.Option<User>, R | RS | RM> => {
  const { entity, policy, interaction, id, source } = guard
  // The check reads one row through `source` and runs no statement: a rule reading
  // another row would be judged by nothing, so it is refused here, not per request.
  const reaching = Option.match(enforced(entity), {
    onNone: () => [],
    onSome: attachment => reachingRules(attachment, interaction),
  })
  if (reaching.length > 0) {
    throw new Error(
      `[foldkit-guard] GuardServer.mutation: ${mutation.name} is checked against ${entity.name}'s ${interaction} rule, whose ${reaching.join(', ')} reads another row (a path or an exists), which a handler's check over the one row it reads cannot judge; declare the write (Mutation.write) and land it through GuardServer.writer over a writer that judges rules in its statement (foldkit-remote-drizzle's writer), or check ${interaction} by a rule over the row alone`,
    )
  }
  if (!rowRules.has(source.visible, policy, entity)) {
    throw new Error(
      `[foldkit-guard] GuardServer.mutation: ${mutation.name}'s Source does not apply ${entity.name}'s Read rules`,
    )
  }
  // The rule is judged over the row as stored, whichever of the two it is held to.
  const judges = Option.exists(enforced(entity), attachment => readsRow(attachment, interaction))
  if (judges && id !== undefined && source.judges !== true) {
    throw new Error(
      `[foldkit-guard] GuardServer.mutation: ${mutation.name}'s Source does not read ${entity.name} as stored, which its ${interaction} rule is judged over; answer EntityRecord.stored from its read and say so (EntitySource.judges)`,
    )
  }
  /**
   * The answer as its writer may now see it: each row of `entity` it carries
   * read back through `source`, and one the handler hid from them deleted.
   */
  const shown = (outcome: MutationOutcome<Output>, principal: Option.Option<User>) =>
    Effect.map(
      Effect.forEach(outcome.entities ?? [], patch =>
        patch.entity !== entity.name
          ? Effect.succeed(Option.some(patch))
          : Effect.map(
              seenRow(
                source,
                asked => rowOf(source, principal, asked, patch.id),
                principal,
                Object.keys(patch.values),
              ),
              Option.map(seen => ({ ...patch, values: seen })),
            ),
      ),
      read => ({
        ...outcome,
        entities: read.flatMap(Option.toArray),
        deleted: [
          ...(outcome.deleted ?? []),
          ...(outcome.entities ?? [])
            .filter((_, index) => Option.isNone(read[index]!))
            .map(({ entity, id }) => ({ entity, id })),
        ],
      }),
    )
  return RemoteServer.mutation<Option.Option<User>, R | RS | RM, Name, Input, Output, Refused>(
    mutation,
    Effect.fn('GuardServer.mutation')(
      function* (context: {
        readonly input: Input
        readonly principal: Option.Option<User>
        readonly requestId: string
      }) {
        const { principal } = context
        // `context.input` was decoded against the mutation's Input before this runs.
        const target = Option.flatMap(Option.fromUndefinedOr(id), of => {
          const named = of(context.input)
          return typeof named === 'string' ? Option.some(named) : named
        })
        const rule = yield* policy.writable(
          entity,
          principal,
          id !== undefined && Option.isNone(target) ? 'Create' : interaction,
        )
        const ruled = Condition.members(rule.condition)
        const input = policy.inputOf(principal)
        if (Option.isNone(target)) {
          const unset = Condition.unsetting(rule.condition, new Set(ruled))
          if (!Condition.holds(unset, StoredRow.of({}), input, () => false, policy.operators)) {
            return yield* Effect.fail(refused(rule.deny))
          }
          return yield* shown(yield* run({ ...context, row: Option.none() }), principal)
        }
        const fields = [...new Set(['id', ...ruled, ...(guard.fields ?? [])])]
        const row = yield* rowOf(source, principal, { fields, judged: ruled }, target.value)
        if (Option.isNone(row)) return yield* Effect.fail(refused(rule.deny))
        const { stored = nothingRead, values } = row.value
        if (!Condition.holds(rule.condition, stored, input, () => false, policy.operators)) {
          return yield* Effect.fail(refused(saying(rule, stored)))
        }
        // The handler is given the row as its writer sees it: what it answers, they read.
        return yield* shown(yield* run({ ...context, row: Option.some(values) }), principal)
      },
      (answered, context) => signInFirst(context.principal, answered),
    ),
  )
}

/**
 * Checks, at startup, that `server` applies the guards of `entities`, the
 * Entities as `Guards.attach` returned them: each one's Source and each
 * query listing it apply its row's Read rules (`GuardDrizzle.visible`, or
 * `GuardServer.memory`), its Source applies its members' and relations'
 * (`GuardServer.filter`), and each declared write of it lands through
 * `GuardServer.writer`, all built from `policy`; and that no query's body
 * filters or orders by a member with a Read rule, its own or one of a row it
 * reaches through a path or an exists, which would answer for the value it
 * hides. A hand-written Source over a guarded Entity would serve
 * every row, and a bare writer would take every write; this throws instead,
 * naming each. A handler (`RemoteServer.mutation`) writes what its code
 * writes, which no check at startup can read. A write a change can come
 * between, through a writer given no revision, is not refused but reported:
 * `UnpinnedWrites`, a warning, to `diagnostics`.
 *
 * ```ts
 * GuardServer.validate(Policy, { entities: [Todo, Project], domain: Data, server: Server })
 * ```
 */
export const validate = <User, R>(
  policy: Policy<User, R>,
  config: {
    readonly entities: ReadonlyArray<AnyEntity>
    /** The Remote domain the server answers, for which Entity each query lists. */
    readonly domain: {
      readonly registry: {
        readonly declared: ReadonlyMap<string, AnyEntity>
        readonly queries: ReadonlyMap<
          string,
          { readonly Result: unknown; readonly body?: AnyQuery | undefined }
        >
      }
    }
    readonly server: ServerDefinition<any, any>
    /** Where the `UnpinnedWrites` warning goes; `Diagnostics.Reporter`'s default, the log, when not given. */
    readonly diagnostics?: ReportDiagnostic | undefined
  },
): void => {
  const byName = new Map(config.entities.map(entity => [entity.name, entity]))
  /** The names each value of `entity` has, as its Source says. */
  const namesOf = (entity: string) => memberNames(config.server.entities.get(entity)?.sharedMembers)
  /** Whether a reached member has a Read rule; one of an Entity not validated has none checked. */
  const hidesFromReach = ({ entity, key }: MemberRef) =>
    Option.exists(
      Option.flatMap(Option.fromUndefinedOr(byName.get(entity)), enforced),
      attachment => valueRuled(attachment, namesOf(entity), key),
    )
  /** Whether who may read the rows of `entity` depends on who is asking. */
  const rowsRuled = (entity: AnyEntity | undefined) =>
    Option.exists(Option.flatMap(Option.fromUndefinedOr(entity), enforced), attachment =>
      readRowsRuled(attachment),
    )
  /**
   * The members each served Entity answers from another's: as its Source says, and the
   * counts and exists its Entity declares over a link of a guarded one.
   */
  const through = [
    ...[...config.server.entities].flatMap(([of, source]) =>
      [...(source.through ?? [])].flatMap(([member, from]) =>
        from.map(each => ({ of, member, from: each })),
      ),
    ),
    ...config.entities.flatMap(entity =>
      Object.values(entity.relations).flatMap(relation => {
        const isIt = (other: { readonly owner: AnyEntity['identity']; readonly key: string }) =>
          other.owner.token === entity.identity.token && other.key === relation.key
        const target = relation.target()
        return Object.entries(target.derived)
          .filter(([, { derives }]) =>
            Derivation.$match(derives, {
              Supplied: () => false,
              Count: ({ relation }) => isIt(relation),
              Exists: ({ relation, viewer }) => isIt(relation) || isIt(viewer),
            }),
          )
          .map(([member]) => ({
            of: target.name,
            member,
            from: { entity: entity.name, key: relation.key },
          }))
      }),
    ),
  ]
  const unknownThrough = [
    ...new Set(
      [...config.server.entities].flatMap(([of, source]) =>
        [...(source.through ?? [])]
          .flatMap(([key, from]) => [{ entity: of, key }, ...from])
          .filter(({ entity, key }) => {
            const known = byName.get(entity) ?? config.domain.registry.declared.get(entity)
            return known !== undefined && !Object.hasOwn(known.members, key)
          })
          .map(
            ({ entity, key }) =>
              `${of}'s \`through\` names ${entity}'s ${key}, which ${entity} does not declare`,
          ),
      ),
    ),
  ]
  // One fact under two names: who hides `Note.project` is told that `Project.notes` says it.
  const toldBy = new Map<string, Set<string>>()
  /** Whether the server serves `member` with nobody having said who may read it. */
  const undecided = (of: string, member: string) => {
    const source = config.server.entities.get(of)
    if (source === undefined || source.fields?.has(member) === false) return false
    const attachment = Option.flatMap(Option.fromUndefinedOr(byName.get(of)), enforced)
    return !Option.exists(attachment, each => readDecided(each, member))
  }
  for (const { of, member, from } of through) {
    if (!undecided(of, member) || !hidesFromReach(from)) continue
    const told = `${of}'s ${member}`
    toldBy.set(told, (toldBy.get(told) ?? new Set()).add(`${from.entity}'s ${from.key}`))
  }
  /** Whether an Entity that holds the rows of a list, or joins it to them, hides a member of them. */
  const mayHide = (of: AnyEntity, listed: AnyEntity) =>
    config.entities.some(entity => {
      const targets = Object.values(entity.relations)
        .filter(({ cardinality }) => cardinality === 'one')
        .map(relation => relation.target())
      const holds =
        Entity.same(entity, listed) ||
        [of, listed].every(end => targets.some(target => Entity.same(target, end)))
      return (
        holds &&
        Object.keys(entity.members).some(key => hidesFromReach({ entity: entity.name, key }))
      )
    })
  // A list says nothing of the link it is found by, so a Source that does not either is asked.
  const unsaid = [...config.domain.registry.declared.values()].flatMap(entity =>
    Object.values(entity.relations)
      .filter(
        ({ key, cardinality, target }) =>
          cardinality === 'many' &&
          config.server.entities.get(entity.name)?.through?.has(key) !== true &&
          undecided(entity.name, key) &&
          mayHide(entity, target()),
      )
      .map(({ key, target }) => ({ told: `${entity.name}'s ${key}`, listed: target().name })),
  )
  const throughProblems = [
    ...unknownThrough,
    ...[...toldBy].map(
      ([told, from]) =>
        `${told} tells what a Read rule hides (it is answered from ${[...from].join(' and ')}) and no Read entry says who may read it; give it a Read rule, or Read: [Guards.anyone] where everybody may, or leave it out of the Source`,
    ),
    ...unsaid.map(
      ({ told, listed }) =>
        `${told} may tell what a Read rule hides, and its Source does not say which members it lists ${listed} by; name them in the Source's \`through\` (an empty list for none), or give it a Read entry of its own`,
    ),
  ]
  // A query the domain does not declare lists an Entity no one can name.
  const undeclared = [...config.server.queries.keys()]
    .filter(query => !config.domain.registry.queries.has(query))
    .map(query => `query ${query} is served, but the domain does not declare it`)
  const entityProblems = config.entities.flatMap(entity =>
    Option.match(enforced(entity), {
      onNone: () => [],
      onSome: attachment => {
        const name = entity.name
        const names = namesOf(name)
        if (attachment.set !== policy.set) {
          return [`${name} carries the guards of ${attachment.set}, not ${policy.set}`]
        }
        // Every guarded Entity's, whether or not it has rules there yet: a rule
        // attached later is then applied, not served past.
        const source = Option.fromUndefinedOr(config.server.entities.get(name))
        const sourceProblems = Option.match(source, {
          onNone: () => [],
          onSome: ({ visible, filter, judges }) => [
            ...(rowRules.has(visible, policy, entity)
              ? []
              : [`${name}'s Source does not apply its Read rules`]),
            ...(memberRules.has(filter, policy, entity)
              ? []
              : [`${name}'s Source does not apply its members' Read rules`]),
            ...(judges === true ||
            !(Object.hasOwn(entity.derived, 'may') || membersRuled(entity, attachment))
              ? []
              : [
                  `${name}'s Source does not read a row as stored, which its members' rules and may are judged over (EntitySource.judges)`,
                ]),
          ],
        })
        const queryProblems = [...config.domain.registry.queries].flatMap(([queryName, query]) => {
          const listed = config.server.queries.get(queryName)
          return listed !== undefined &&
            lists(query.Result, name) &&
            !rowRules.has(listed.visible, policy, entity)
            ? [`query ${queryName} lists ${name} without its Read rules`]
            : []
        })
        // A row the reader may see with a member it may not still answers a
        // filter or an order on that member: `cost < $max`, halved twenty
        // times, reads the cost the row came back without.
        const bodyProblems = [...config.domain.registry.queries].flatMap(
          ([queryName, { body, Result }]) => {
            if (!(body === undefined ? lists(Result, name) : body.entity.name === name)) return []
            // What its source says it discloses is meant; one that says nothing is read here.
            const asked =
              config.server.queries.get(queryName)?.asks?.members ??
              (body === undefined ? [] : askedMembers(body.where, body.orderBy))
            const own = (by: Asked['by']) =>
              hiddenOf(
                attachment,
                names,
                asked.filter(each => !each.reached && each.by === by),
              )
            const reached = asked.filter(each => each.reached && hidesFromReach(each))
            return [
              ...own('Filter').map(
                member => `query ${queryName} filters ${name} by ${member}, which has a Read rule`,
              ),
              ...own('Order').map(
                member => `query ${queryName} orders ${name} by ${member}, which has a Read rule`,
              ),
              ...new Set(
                reached.map(
                  ({ entity, key }) =>
                    `query ${queryName} reaches ${entity}'s ${key}, which has a Read rule`,
                ),
              ),
            ]
          },
        )
        // So does the order of a list this Entity's rows hold.
        const listProblems = [
          ...Option.match(source, { onNone: () => [], onSome: each => [...(each.asks ?? [])] }),
        ].flatMap(([relation, asked]) =>
          asked
            .filter(hidesFromReach)
            .map(
              ({ entity, key }) =>
                `${name}'s ${relation} is ordered by ${entity}'s ${key}, which has a Read rule`,
            ),
        )
        const writeProblems = [...config.server.mutations].flatMap(([mutation, source]) => {
          if (source.writes === undefined || source.writes.entity !== name) return []
          if (!writeRules.has(source.writes.writer, policy, entity)) {
            return [`write ${mutation} writes ${name} without its write rules`]
          }
          const { write, writer } = source.writes
          const interaction = Match.valueTags(write, {
            Insert: () => 'Create',
            Update: () => 'Update',
            Delete: () => 'Delete',
          })
          // Left without a rule under 'allow', a served write is anyone's: that is
          // written down as `Guards.anyone`, never left to a forgotten rule.
          const open =
            attachment.unguarded === 'allow' &&
            Option.isNone(surfaceOf(attachment, { _tag: 'Row', interaction }))
              ? [
                  `write ${mutation} ${interaction === 'Create' ? 'creates' : `${interaction.toLowerCase()}s`} ${name}, which has no ${interaction} rule, so unguarded: 'allow' lets anyone; give it one, or [Guards.anyone] to say anyone may`,
                ]
              : []
          // Unmet or written, Conflict or not, answers for a member its writer may not read.
          const when = Option.match(write.when, {
            onNone: () => [],
            onSome: body => hiddenOf(attachment, names, Query.dependencies(body).predicate),
          })
          const computed = write.assignments.flatMap(assignment =>
            hiddenOf(attachment, names, dependenciesOf(assignment.expr).fields).map(
              member =>
                `write ${mutation} computes ${name}'s ${assignment.field.key} from its ${member}, which has a Read rule`,
            ),
          )
          const expected = write.expect?.field.key
          const pin = typeof writer === 'object' && writer !== null ? pins.get(writer) : undefined
          const writerRev =
            typeof writer === 'object' && writer !== null && 'revision' in writer
              ? (writer as { readonly revision?: string }).revision
              : undefined
          const pinnedField = pin !== undefined && Option.isSome(pin) ? pin.value : undefined
          const revField = writerRev ?? pinnedField
          // Where one says less than the other, the rules of a name it leaves out go unasked,
          // of the row written and of each whose link a delete clears.
          const keeps =
            typeof writer === 'object' && writer !== null ? oneValues.get(writer) : undefined
          const apart = [...(keeps ?? new Map([[name, []]]))].flatMap(([of, shared]) => {
            const reads = config.server.entities.get(of)
            if (reads === undefined || (of !== name && interaction !== 'Delete')) return []
            const [read, written] = [oneValue(reads.sharedMembers ?? []), oneValue(shared)]
            return read === written
              ? []
              : [
                  `write ${mutation}'s writer keeps ${written} as one value${of === name ? '' : ` of ${of}`}, and ${of}'s Source ${read}; say the same of both (sharedMembers)`,
                ]
          })
          return [
            ...open,
            ...apart,
            ...when.map(
              member =>
                `write ${mutation}'s precondition reads ${name}'s ${member}, which has a Read rule`,
            ),
            ...computed,
            ...(expected !== undefined && valueRuled(attachment, names, expected)
              ? [`write ${mutation} expects ${name}'s ${expected}, which has a Read rule`]
              : []),
            ...(revField !== undefined &&
            revField !== expected &&
            valueRuled(attachment, names, revField)
              ? [`write ${mutation} carries ${name}'s revision ${revField}, which has a Read rule`]
              : []),
            ...(expected !== undefined &&
            pin !== undefined &&
            Option.exists(pin, field => field !== expected)
              ? [
                  `write ${mutation} expects ${name}'s ${expected}, but its writer pins ${Option.getOrThrow(pin)}`,
                ]
              : []),
          ]
        })
        // A shared field goes to every live subscriber as written: no rule may tell them apart.
        const shared: ReadonlyArray<string> = Option.match(source, {
          onNone: () => [],
          onSome: source => [...(source.shared ?? [])],
        })
        const sharedProblems = [
          ...(shared.length > 0 && readRowsRuled(attachment)
            ? [`${name}'s Source shares ${shared.join(', ')}, but its rows have a Read rule`]
            : []),
          // Each reader's own answer, whoever may read the row.
          ...(shared.includes('may') && asksMay(entity, ['may'])
            ? [`${name}'s Source shares may, which is answered for each reader`]
            : []),
          ...shared.flatMap(member => {
            const own = valueRuled(attachment, names, member)
              ? [`${name}'s Source shares ${member}, which has a Read rule`]
              : []
            if (!Object.hasOwn(entity.relations, member)) return own
            const target = entity.relations[member]!.target().name
            if (!byName.has(target))
              return [...own, `${name}'s Source shares ${member}, whose ${target} is not validated`]
            return rowsRuled(byName.get(target))
              ? [...own, `${name}'s Source shares ${member}, whose rows have a Read rule`]
              : own
          }),
        ]
        // A rule calling an operator the policy's table does not run would fail when
        // asked, so the server does not start with one (expr-operations-DESIGN §5.6).
        const operatorProblems = attachedRules(attachment).flatMap(rule =>
          Match.value(rule).pipe(
            Match.tag('RowGuard', guard =>
              Query.unsupported(guard.query, ruleOperations, policy.operators).map(
                missing =>
                  `${name}'s ${guard.name} calls ${missing}, which the policy does not run`,
              ),
            ),
            Match.orElse(() => []),
          ),
        )
        // A live Source sends what it reads: only one reading through the Source
        // checked above is known to send what a read would.
        const live = Option.fromUndefinedOr(config.server.live.get(name))
        const liveProblems = Option.exists(
          live,
          ({ reads }) => !Option.exists(source, checked => checked === reads),
        )
          ? [
              `${name}'s live Source does not read through its guarded Source; poll through that Source (pollLive) or serve changes through a live hub`,
            ]
          : []
        return [
          ...sourceProblems,
          ...queryProblems,
          ...bodyProblems,
          ...listProblems,
          ...writeProblems,
          ...sharedProblems,
          ...operatorProblems,
          ...liveProblems,
        ]
      },
    }),
  )
  const problems = [...undeclared, ...entityProblems, ...throughProblems]
  if (problems.length > 0) {
    throw new Error(`[foldkit-guard] GuardServer.validate: ${problems.join('; ')}`)
  }
  // Not refused yet: a writer given no revision is how every writer was made before it.
  // Named only where a change between the check and the write can happen: an update
  // always, a delete where the server updates that Entity, an insert, with no row, never.
  const updated = new Set(
    [...config.server.mutations.values()]
      .flatMap(source => (source.writes === undefined ? [] : [source.writes]))
      .filter(writes => writes.write._tag === 'Update')
      .map(writes => writes.entity),
  )
  const unpinned = [...config.server.mutations].flatMap(([mutation, source]) => {
    const writes = source.writes
    if (writes === undefined) return []
    const writer = writes.writer
    const pin = typeof writer === 'object' && writer !== null ? pins.get(writer) : undefined
    if (pin === undefined || Option.isSome(pin)) return []
    const races = Match.valueTags(writes.write, {
      Update: () => true,
      Delete: () => updated.has(writes.entity),
      Insert: () => false,
    })
    return races ? [mutation] : []
  })
  if (unpinned.length > 0) {
    // A startup check runs before any Effect of the server's, so the reporter is an option.
    const report = Diagnostics.report(unpinnedWrites(unpinned))
    const { diagnostics } = config
    Effect.runFork(
      diagnostics === undefined
        ? report
        : Effect.provideService(report, Diagnostics.Reporter, diagnostics),
    )
  }
}

/**
 * `entities`, refused where one's Read rule reads another row: a memory
 * server's `readable` judges each stored row alone and runs no statement, so
 * such a rule would fail every read of the Entity.
 */
const readingOneRow = (entities: ReadonlyArray<AnyEntity>): ReadonlyArray<AnyEntity> => {
  for (const entity of entities) {
    const reaching = Option.match(enforced(entity), {
      onNone: () => [],
      onSome: attachment => reachingRules(attachment, 'Read'),
    })
    if (reaching.length > 0) {
      throw new Error(
        `[foldkit-guard] GuardServer.memory: ${entity.name}'s Read rule's ${reaching.join(', ')} reads another row (a path or an exists), which a memory server, judging each stored row alone, cannot judge; serve ${entity.name} from a table whose statement judges it (GuardDrizzle.visible), or rule Read over the row alone`,
      )
    }
  }
  return entities
}

/** Whether a read asks for `may`, of an Entity that has it (`Guards.may`). */
const asksMay = (entity: AnyEntity, fields: ReadonlyArray<string>) =>
  fields.includes('may') && Object.hasOwn(entity.derived, 'may')

/** Whether some member or relation of `entity` has a Read rule. */
const membersRuled = (entity: AnyEntity, attachment: Attachment): boolean =>
  Object.keys(entity.members).some(member => readRuled(attachment, member))

/** How one principal's `may` is answered: the members its rules read, and the answer over a row. */
interface MayPlan {
  readonly judged: ReadonlyArray<string>
  readonly answer: (row: StoredRow, hidden: ReadonlySet<string>) => MayAnswer
}

/**
 * `may` for `principal`: each row interaction's rule, each member's own
 * `Update`, each relation's `Link` and `Unlink`, decided once and held over
 * each row as a write's check would hold them over it as it is.
 */
const mayOf = <User, R>(
  entity: AnyEntity,
  policy: Policy<User, R>,
  principal: Option.Option<User>,
): Effect.Effect<MayPlan, never, R> =>
  Effect.map(
    mayRules(entity, {
      // A named one was attached as an `InteractionKey`; its key is the name.
      row: interaction => policy.writable(entity, principal, interaction as InteractionKey),
      members: members => policy.writeMembers(entity, principal, members, 'Update'),
      relation: (relation, interaction) =>
        policy.linkable(entity, principal, relation, interaction),
    }),
    (rules): MayPlan => {
      const input = policy.inputOf(principal)
      const dependencies = new Map(
        mayConditions(rules).map(condition => [condition, Condition.members(condition)]),
      )
      return {
        judged: [...new Set([...dependencies.values()].flat())],
        // A rule reading another row is the write's statement's to judge: not answered here.
        // Nor is one whose answer would tell of a member, or a row, hidden from its reader.
        answer: (row, hidden) =>
          answerOf(rules, condition =>
            dependencies.get(condition)!.some(member => hidden.has(member)) ||
            tellsOfHidden(condition, row)
              ? Option.none()
              : Condition.decided(Condition.residual(condition, row, input, policy.operators)),
          ),
      }
    },
  )

/** The words a refusal gives: an `explain`'s, or none. */
const explained = (deny: Deny): Option.Option<string> =>
  Match.valueTags(deny, {
    Explain: ({ reason }) => Option.some(reason),
    Forbidden: () => Option.none(),
    NotFound: () => Option.none(),
    Omit: () => Option.none(),
    Redact: () => Option.none(),
  })

/**
 * The guarded descriptor of each Entity a delete of `root`'s row takes rows of
 * under their own `Delete` rule (`authorizedBy: 'child'`), followed through
 * every cascade, `root` itself for a cascade into its own Entity. Refused
 * where one is not among `children`, and where a child is given that no
 * such cascade reaches, so the option cannot quietly say nothing.
 */
const cascadeJudges = (
  root: AnyEntity,
  children: ReadonlyArray<AnyEntity>,
): ReadonlyArray<AnyEntity> => {
  const given = new Map(children.map(child => [child.identity.token, child]))
  given.set(root.identity.token, root)
  const judged = new Map<symbol, AnyEntity>()
  const seen = new Set([root.identity.token])
  const queue: Array<AnyEntity> = [root]
  for (let next = queue.shift(); next !== undefined; next = queue.shift())
    for (const { relation, owner } of Entity.cascading(next)) {
      const token = owner.identity.token
      const own = Entity.heldToItsOwn(relation)
      if (own && !judged.has(token)) {
        const guarded = given.get(token)
        if (guarded === undefined)
          throw new Error(
            `[foldkit-guard] GuardServer.writer: a delete of ${root.name} takes ${owner.name} rows under their own Delete rule (${owner.name}.${relation.key}); give ${owner.name}'s guarded Entity as children: [${owner.name}], or declare the relation authorizedBy: 'parent'`,
          )
        judged.set(token, guarded)
      }
      if (!seen.has(token)) {
        seen.add(token)
        queue.push(owner)
      }
    }
  return [...judged.values()]
}

/**
 * The guarded descriptor of each Entity whose link a delete of `root`'s row
 * clears (`onDelete: 'setNull'`, #467), with the relations it clears: each
 * such row is held to its own `Update` rules over the link. Refused where one
 * is not among `children`.
 */
const clearJudges = (
  root: AnyEntity,
  children: ReadonlyArray<AnyEntity>,
): ReadonlyArray<{ readonly child: AnyEntity; readonly relations: ReadonlyArray<string> }> => {
  const given = new Map(children.map(child => [child.identity.token, child]))
  given.set(root.identity.token, root)
  const judged = new Map<symbol, { child: AnyEntity; relations: Array<string> }>()
  for (const { relation, owner } of Entity.clearing(root)) {
    // Its parent's Delete rule lets the link go.
    if (!Entity.heldToItsOwn(relation)) continue
    const token = owner.identity.token
    const guarded = given.get(token)
    if (guarded === undefined)
      throw new Error(
        `[foldkit-guard] GuardServer.writer: a delete of ${root.name} clears ${owner.name}.${relation.key} under ${owner.name}'s own Update rules; give ${owner.name}'s guarded Entity as children: [${owner.name}], or let whoever may delete the ${root.name} clear it (authorizedBy: 'parent' beside its onDelete)`,
      )
    const known = judged.get(token) ?? { child: guarded, relations: [] }
    known.relations.push(relation.key)
    judged.set(token, known)
  }
  return [...judged.values()]
}

/**
 * What is left of a condition, as a writer's statement judges it: each row
 * guard a body over the row, its input the principal's (`G.inputOf`), and its
 * context the one it was decided for. An inherited Read, which a writer
 * refuses, requires what no row holds.
 */
const requirementOf = (
  condition: Condition,
  input: Readonly<Record<string, unknown>>,
): RowRequirement =>
  Match.valueTags(condition, {
    Always: () => RowRequirement.All({ of: [] }),
    Never: () => RowRequirement.Any({ of: [] }),
    Row: ({ guard, context }) => RowRequirement.Body({ query: guard.query, input, context }),
    Inherit: () => RowRequirement.Any({ of: [] }),
    And: ({ conditions }) =>
      RowRequirement.All({ of: conditions.map(each => requirementOf(each, input)) }),
    Or: ({ conditions }) =>
      RowRequirement.Any({ of: conditions.map(each => requirementOf(each, input)) }),
  })

/**
 * A visitor's refused write as a sign-in it needs: `Unauthenticated`, never
 * `Forbidden`, so a client tells a session that ended (its cookie gone, it
 * asks as a visitor) from a person refused, and a durable write waits for the
 * sign-in rather than failing (#403). A refusal's words go with it.
 */
const signInFirst = <User, A, E, R>(
  principal: Option.Option<User>,
  write: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | RemoteUnauthenticated, R> =>
  Option.isSome(principal)
    ? write
    : Effect.mapError(write, error =>
        error instanceof RemoteForbidden ? RemoteServer.unauthenticated(error.reason) : error,
      )

const refused = (deny: Deny) =>
  Match.valueTags(deny, {
    Explain: ({ reason }) => RemoteServer.forbid(reason),
    Forbidden: () => RemoteServer.forbid(),
    NotFound: () => RemoteServer.forbid(),
    Omit: () => RemoteServer.forbid(),
    Redact: () => RemoteServer.forbid(),
  })

/** One row, by id, as `principal` may read it through `source`. */
const rowOf = <P, R>(source: EntitySource<P, R>, principal: P, asked: Asking, id: string) =>
  Effect.map(source.read({ ids: [id], ...asked, principal }), records =>
    Option.fromUndefinedOr(records.find(record => record.id === id)),
  )

/** What is asked of a row: the members to show, and those a rule is judged over. */
type Asking = Pick<ReadPlan, 'fields' | 'judged'>

/**
 * Row `id` of `fields` as `principal` may see it, through `see`'s `authorize`
 * and `filter` as a Source applies them, and no more than was asked: what an
 * answer shows its writer. None when the row is not there to them.
 */
const seenRow = /* @__PURE__ */ Effect.fnUntraced(function* <P, R, RS>(
  see: Pick<EntitySource<P, RS>, 'authorize' | 'filter' | 'sharedMembers'>,
  read: (asked: Asking) => Effect.Effect<Option.Option<EntityRecord>, RemoteServerError, R>,
  principal: P,
  fields: ReadonlyArray<string>,
): Effect.fn.Return<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError, R | RS> {
  const allowed = authorizedFields(see, principal, fields)
  const plan: ReadPlan =
    see.filter === undefined
      ? { fields: allowed, apply: noMembers, hides: [] }
      : yield* see.filter(principal, allowed, see.sharedMembers ?? [])
  // The id too: a row asked for nothing else is still there or not.
  const row = yield* read({
    fields: [...new Set(['id', ...plan.fields])],
    judged: plan.judged,
  })
  return Option.map(row, record => {
    const shown = plan.apply(record).values
    return Object.fromEntries(
      allowed.filter(field => Object.hasOwn(shown, field)).map(field => [field, shown[field]]),
    )
  })
})

/** A link's value as a row holds it: the ref's key, or `null` for none. */
const linkKey = (link: Option.Option<{ readonly entity: string; readonly id: string }>) =>
  Option.match(link, { onNone: () => null, onSome: ref => `${ref.entity}:${ref.id}` })

/** Whether a query's result is a connection over `entity`. */
const lists = (result: unknown, entity: string): boolean =>
  typeof result === 'object' && result !== null && 'entity' in result && result.entity === entity
