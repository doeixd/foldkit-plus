/**
 * The members of an Entity by the column each is stored in: a field and a
 * `one` relation may be one column, and whichever name writes it writes both.
 */
import type { AnyColumn } from 'drizzle-orm'
import { Match, Schema } from 'effect'
import type { AnyWrite } from 'foldkit-entity'
import type { MemberHolds, SharedMembers } from 'foldkit-remote-server'
import type { AnyEntityBinding } from './binding.js'

/** Each member stored in a column of the table: a field, and a `one` relation by its foreign key. */
export const storedMembers = ({
  columns,
  relations,
}: Pick<AnyEntityBinding, 'columns' | 'relations'>): ReadonlyArray<{
  readonly name: string
  readonly column: AnyColumn
  readonly link: boolean
}> => [
  ...Object.entries(columns).map(([name, column]) => ({ name, column, link: false })),
  ...Object.entries(relations).flatMap(([name, relation]) =>
    relation.kind === 'one' ? [{ name, column: relation.field, link: true }] : [],
  ),
]

/**
 * The names of each column that has more than one: a field and the `one`
 * relation it is the foreign key of, or two fields. The one answer to which
 * members a stored value is, for a write's rules, a read's and a guard's.
 */
export const sharedMembersOf = (
  binding: Pick<AnyEntityBinding, 'columns' | 'relations'>,
): SharedMembers => {
  const named = new Map<AnyColumn, Array<string>>()
  for (const { name, column } of storedMembers(binding))
    named.set(column, [...(named.get(column) ?? []), name])
  return [...named.values()].filter(names => names.length > 1)
}

/**
 * What `member` of `binding` holds: the id of its target's row, or its field's value. A
 * column whose field the binding leaves out has no Schema: it is known as a number or not.
 */
export const holdsOf =
  (binding: Pick<AnyEntityBinding, 'columns' | 'fields' | 'relations'>) =>
  (member: string): MemberHolds => {
    const relation = Object.hasOwn(binding.relations, member)
      ? binding.relations[member]
      : undefined
    if (relation !== undefined) return { target: relation.entity.name }
    const isNumber = String(binding.columns[member]?.dataType).startsWith('number')
    return { field: binding.fields[member] ?? (isNumber ? Schema.Number : Schema.Unknown) }
  }

/** The members `write` writes from its input, by name. */
export const writtenMembers = (write: AnyWrite): ReadonlyArray<string> => [
  ...write.sets.map(set => set.field.key),
  ...write.links.map(link => link.relation.key),
  ...write.increments.map(increment => increment.field.key),
  ...write.assignments.map(assignment => assignment.field.key),
]

/**
 * Why `write` cannot land through `binding`: a member it moves or computes
 * stored on the column of another it writes, whose value would be judged and
 * then replaced. An update moves on its revision (`revision`) too. Two members
 * it sets are compared at the request, where they may hold one value.
 */
export const columnClashes = (
  write: AnyWrite,
  binding: AnyEntityBinding,
  revision: string | undefined,
): ReadonlyArray<string> => {
  const moved = new Set([
    ...write.increments.map(increment => increment.field.key),
    ...write.assignments.map(assignment => assignment.field.key),
    ...Match.valueTags(write, {
      Update: () => [write.expect?.field.key, revision],
      Insert: () => [],
      Delete: () => [],
    }),
  ])
  const written = new Set([...writtenMembers(write), ...moved])
  const named = storedMembers(binding).filter(({ name }) => written.has(name))
  return named.flatMap(({ name, column }, at) =>
    named
      .slice(0, at)
      .filter(other => other.column === column && (moved.has(name) || moved.has(other.name)))
      .map(
        other =>
          `it writes "${other.name}" and "${name}", both stored on column "${column.name}", and does not only set them; write one of them`,
      ),
  )
}
