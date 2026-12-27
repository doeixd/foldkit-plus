/**
 * What a member of a row tells of other rows: a list, a count and an exists are
 * answered from the links that point here, and from what filters them. Which rows
 * a principal may see through one is said here once (`seenThrough`), for them all.
 */
import {
  Column,
  and,
  getColumnTable,
  getTableName,
  is,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm'
import { Array as Arr, Effect, Match, Option } from 'effect'
import { askedMembers, Query, type AnyQuery } from 'foldkit-entity'
import { RemoteServerError, type Discloses, type MemberRef } from 'foldkit-remote-server'
import type { AnyEntityBinding, RelationBinding, Visible } from './binding.js'
import { storedMembers } from './members.js'
import { columnsIn } from './orderAsks.js'
import { checkVisible, visibleFor } from './visible.js'

/** A member answered from other rows: the relation it follows, and the columns it finds them by. */
interface Followed {
  readonly member: string
  readonly relation: Exclude<RelationBinding, { readonly kind: 'one' }>
  readonly columns: ReadonlyArray<AnyColumn>
}

/** The members of `binding` answered from other rows: each list and one-to-one inverse, count and exists. */
const followed = (binding: AnyEntityBinding): ReadonlyArray<Followed> => {
  const following = (
    member: string,
    relation: RelationBinding | undefined,
    besides: ReadonlyArray<AnyColumn>,
  ): ReadonlyArray<Followed> =>
    relation === undefined || relation.kind === 'one'
      ? []
      : [
          {
            member,
            relation,
            columns: Arr.dedupe([
              ...(relation.kind === 'many'
                ? [relation.foreignKey]
                : [relation.localColumn, relation.foreignColumn]),
              ...columnsIn(relation.where),
              ...besides,
            ]),
          },
        ]
  return [
    ...Object.entries(binding.relations).flatMap(([member, relation]) =>
      following(member, relation, []),
    ),
    ...Object.entries(binding.computed).flatMap(([member, { relation, over, where, viewer }]) =>
      following(member, over ?? binding.relations[relation], [
        ...columnsIn(where),
        ...(viewer === undefined ? [] : [viewer.column]),
      ]),
    ),
  ]
}

/**
 * The members of other Entities each member of `binding` is answered from, by
 * member: `Project.notes`, and a count of them, from `Note.project`. A column no
 * Entity is bound to has no name, and so no rule.
 */
export const answeredThrough = (
  binding: AnyEntityBinding,
): ReadonlyMap<string, ReadonlyArray<MemberRef>> =>
  new Map(
    followed(binding).map(({ member, relation, columns }) => [
      member,
      columns.flatMap(column =>
        (binding.boundTo?.(getColumnTable(column)) ?? [relation.entity]).flatMap(bound =>
          membersOf(bound, column).map(key => ({ entity: bound.name, key })),
        ),
      ),
    ]),
  )

/**
 * The Entities whose rows each member of `binding` tells of, by member
 * (`EntitySource.tellsOf`): none for a column of the row, a ref's target, and for a member
 * answered from other rows theirs and those of each table it finds or orders them by. Left
 * out, so that nobody takes it for known: a member under one of `policies`, which is asked
 * who reads, and one that reads a table this binding was not told the Entities of.
 */
export const entitiesTold = (
  binding: AnyEntityBinding,
  policies: ReadonlyArray<string>,
): ReadonlyMap<string, ReadonlyArray<string>> => {
  const boundTo = (
    table: AnyEntityBinding['table'],
    target: AnyEntityBinding,
  ): Option.Option<ReadonlyArray<string>> =>
    binding.boundTo === undefined
      ? Option.liftPredicate([target.name], () => table === target.table)
      : Option.some(binding.boundTo(table).map(({ name }) => name))
  return new Map<string, ReadonlyArray<string>>([
    ...storedMembers(binding).map(({ name }) => [name, []] as const),
    ...Object.entries(binding.relations).flatMap(([member, relation]) =>
      relation.kind === 'one' ? [[member, [relation.entity.name]] as const] : [],
    ),
    ...followed(binding).flatMap(({ member, relation, columns }) => {
      const asked = binding.computed[member]?.relation ?? member
      if (policies.includes(asked)) return []
      const read = [...columns, ...(relation.orderBy ?? []).flatMap(({ key }) => columnsIn(key))]
      return Option.match(
        Option.all(
          Arr.dedupe(read.map(getColumnTable))
            .filter(table => table !== binding.table)
            .map(table => boundTo(table, relation.entity)),
        ),
        {
          onNone: () => [],
          onSome: names => [[member, Arr.dedupe([relation.entity.name, ...names.flat()])] as const],
        },
      )
    }),
  ])
}

/** The members of `binding` stored in `column`. */
const membersOf = (binding: AnyEntityBinding, column: AnyColumn): ReadonlyArray<string> =>
  storedMembers(binding)
    .filter(stored => stored.column === column)
    .map(({ name }) => name)

/** Whether `said` names what `column` of `bound` stores: the column, or a member it is. */
const names = (said: Discloses | AnyColumn, column: AnyColumn, bound: AnyEntityBinding): boolean =>
  is(said, Column)
    ? said === column
    : said.owner.name === bound.name && membersOf(bound, column).includes(said.key)

/** The Read rules of what `columns` of `bound` store, by every name of each: none for one with no name. */
const readRules = (
  bound: AnyEntityBinding,
  columns: ReadonlyArray<AnyColumn>,
): ReadonlyArray<Visible> => {
  const members = columns.flatMap(column => membersOf(bound, column))
  const visible = members.length === 0 ? undefined : bound.visible?.members?.(members)
  checkVisible(bound, visible)
  return visible === undefined ? [] : [visible]
}

/**
 * The Read rules a query's `body` is held to for the links it follows, less those of a
 * member `discloses` names. `of`: of the members it reads of an Entity's rows its paths
 * and exists reach, so a row whose such member its reader may not read is not reached.
 * `followed`: of the links it follows from a row it lists.
 */
export const reachedRules = (
  binding: AnyEntityBinding,
  body: AnyQuery,
  discloses: ReadonlyArray<Discloses | AnyColumn>,
): {
  readonly of: (owner: { readonly token: symbol }) => ReadonlyArray<Visible>
  readonly followed: ReadonlyArray<Visible>
} => {
  const rulesOf = (bound: AnyEntityBinding, keys: ReadonlyArray<string>) =>
    readRules(
      bound,
      storedMembers(bound).flatMap(({ name, column }) =>
        keys.includes(name) && !discloses.some(said => names(said, column, bound)) ? [column] : [],
      ),
    )
  const reached = askedMembers(body.where, body.orderBy).filter(each => each.reached)
  const rules = new Map(
    Query.reached(body).map(owner => [
      owner.token,
      Option.match(
        Option.flatMap(Option.fromUndefinedOr(binding.reach), reach => reach(owner)),
        {
          onNone: () => [],
          onSome: bound =>
            rulesOf(
              bound,
              reached.filter(each => each.owner.token === owner.token).map(({ key }) => key),
            ),
        },
      ),
    ]),
  )
  return {
    of: owner => rules.get(owner.token) ?? [],
    followed: rulesOf(
      binding,
      Query.dependencies(body).reaches.flatMap(each =>
        Match.valueTags(each, {
          ViewerPath: () => [],
          Path: ({ via }) => via.slice(0, 1).map(({ key }) => key),
          Exists: ({ via }) => via.slice(0, 1).map(({ key }) => key),
        }),
      ),
    ),
  }
}

/** The rows `rules`, all of them, admit for a principal, over `binding`. */
export const admitted = (
  binding: AnyEntityBinding,
  principal: unknown,
  rules: ReadonlyArray<Visible | undefined>,
): Effect.Effect<SQL | undefined, RemoteServerError> =>
  Effect.map(
    Effect.forEach(rules, rule =>
      rule === undefined ? Effect.succeed(undefined) : visibleFor(binding, principal, rule),
    ),
    conditions => and(...conditions),
  )

/**
 * Which rows a principal may see through the links that point at a row of
 * `binding`: the rows of the target they may see, found by members they may read.
 * A member is read where its row is and each rule of its value allows it, so a row
 * of a table between that they may not see joins nothing. What `discloses` names is
 * told whatever its rules say; the target's own rows never are.
 *
 * A row read by neither the target nor the table between (a subquery in a
 * `where`) cannot be held to its rule here: where the principal has one, the read
 * is refused.
 */
export const seenThrough = (
  binding: AnyEntityBinding,
  discloses: ReadonlyArray<Discloses | AnyColumn>,
): {
  /** The condition a row `member` is answered from must hold. */
  readonly rows: (
    member: string,
    principal: unknown,
  ) => Effect.Effect<SQL | undefined, RemoteServerError>
  /** Whether `said` names something a member of `binding` finds its rows by. */
  readonly discloses: (said: Discloses | AnyColumn) => boolean
} => {
  const members = followed(binding).map(({ member, relation, columns }) => {
    const target = relation.entity
    const between = relation.kind === 'manyToMany' ? relation.through : undefined
    const read = Arr.dedupe(columns.map(getColumnTable)).flatMap(table =>
      // The relation says which Entity of its table it lists; a table between names none, so
      // each Entity bound to it is asked.
      (table === target.table ? [target] : (binding.boundTo?.(table) ?? [])).map(bound => ({
        bound,
        columns: columns.filter(column => getColumnTable(column) === table),
        joined: table === target.table || table === between,
      })),
    )
    const held = read.flatMap(({ bound, columns, joined }) => {
      const untold = columns.filter(column => !discloses.some(said => names(said, column, bound)))
      if (bound !== target) checkVisible(bound, bound.visible)
      const rows = bound === target || untold.length === 0 ? undefined : bound.visible
      return [...(rows === undefined ? [] : [rows]), ...readRules(bound, untold)].map(visible => ({
        bound,
        visible,
        joined,
      }))
    })
    return { member, target, read, held }
  })
  return {
    discloses: said =>
      members.some(({ read }) =>
        read.some(({ bound, columns }) => columns.some(column => names(said, column, bound))),
      ),
    rows: Effect.fnUntraced(function* (member, principal) {
      const found = members.find(each => each.member === member)
      if (found === undefined) return undefined
      const admits = yield* Effect.forEach(found.held, ({ bound, visible, joined }) =>
        Effect.flatMap(visibleFor(bound, principal, visible), admitted =>
          admitted === undefined || joined
            ? Effect.succeed(admitted)
            : new RemoteServerError({
                message: `${binding.name}'s ${member} is filtered by what "${getTableName(bound.table)}" holds, and ${bound.name}'s Read rules cannot be asked of it there: name what it reads in the source's discloses where telling it is meant`,
              }),
        ),
      )
      return and(yield* visibleFor(found.target, principal), ...admits)
    }),
  }
}
