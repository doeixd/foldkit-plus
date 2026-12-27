/**
 * What a member of a row tells of other rows: a list, a count and an exists are
 * answered from the links that point here, and from what filters them.
 */
import type { AnyColumn } from 'drizzle-orm'
import type { MemberRef } from 'foldkit-remote-server'
import type { AnyEntityBinding, RelationBinding } from './binding.js'
import { storedMembers } from './members.js'
import { columnsIn } from './orderAsks.js'

/** The columns a collection finds its rows by, and those its own filter reads. */
const columnsOf = (relation: RelationBinding | undefined): ReadonlyArray<AnyColumn> =>
  relation === undefined || relation.kind === 'one'
    ? []
    : [
        ...(relation.kind === 'many'
          ? [relation.foreignKey]
          : [relation.localColumn, relation.foreignColumn]),
        ...columnsIn(relation.where),
      ]

/**
 * The members of other Entities each member of `binding` is answered from, by
 * member: `Project.notes`, and a count of them, from `Note.project`. A column no
 * Entity is bound to has no name, and so no rule.
 */
export const answeredThrough = (
  binding: AnyEntityBinding,
): ReadonlyMap<string, ReadonlyArray<MemberRef>> => {
  const collections = Object.entries(binding.relations).flatMap(([member, relation]) =>
    relation.kind === 'one' ? [] : [[member, columnsOf(relation), relation.entity] as const],
  )
  const computed = Object.entries(binding.computed).flatMap(
    ([member, { relation, over, where, viewer }]) => {
      const counted = over ?? binding.relations[relation]
      return counted === undefined
        ? []
        : [
            [
              member,
              [
                ...columnsOf(counted),
                ...columnsIn(where),
                ...(viewer === undefined ? [] : [viewer.column]),
              ],
              counted.entity,
            ] as const,
          ]
    },
  )
  return new Map(
    [...collections, ...computed].map(([member, columns, target]) => [
      member,
      [...new Set(columns)].flatMap(
        column => binding.membersAt?.(column) ?? membersOf(target, column),
      ),
    ]),
  )
}

/** The members of `binding` stored in `column`. */
export const membersOf = (binding: AnyEntityBinding, column: AnyColumn): ReadonlyArray<MemberRef> =>
  storedMembers(binding)
    .filter(stored => stored.column === column)
    .map(({ name }) => ({ entity: binding.name, key: name }))
