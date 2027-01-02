import { Schema } from 'effect'
import type { EntityMember } from 'foldkit-entity'

/**
 * The members of one Entity its store keeps as one value, a list of names for
 * each such value: `[['authorId', 'author'], ['code', 'label']]`, where a table
 * has one column for the field `authorId` and the relation `author`, and one for
 * two fields. Whoever writes or reads a value does so under every name it has,
 * whichever they used, so the rules of each name are asked. Two lists with a name in
 * common are one value.
 */
export type SharedMembers = ReadonlyArray<ReadonlyArray<string>>

/** `SharedMembers` as you write them: the members themselves, `[[Task.fields.authorId, Task.relations.author]]`. */
export type SharedMemberRefs = ReadonlyArray<ReadonlyArray<EntityMember>>

const problem = (message: string) => new Error(`[foldkit-remote-server] ${message}`)

/**
 * The key of `member`, held to being one of `of`, whose members are `declared` where
 * they are known. The compiler refuses a misspelt reference; this refuses it, and a
 * member of another Entity, to code that is not compiled.
 */
export const memberKey = (
  member: EntityMember | undefined,
  of: string,
  declared: Readonly<Record<string, unknown>> | undefined,
  option: string,
): string => {
  if (member === undefined) throw problem(`${of}'s ${option} names a member that does not exist`)
  const { owner, key } = member
  if (owner.name !== of)
    throw problem(`${of}'s ${option} names ${owner.name}'s ${key}, not a member of ${of}`)
  if (declared !== undefined && !Object.hasOwn(declared, key))
    throw problem(`${of}'s ${option} names ${key}, which ${of} does not declare`)
  return key
}

/**
 * What an `EntityWriter` of your own gives as `sharedMembers`: for the Entity it writes and
 * each whose links its deletes clear, the members kept as one value.
 */
export const sharedMembers = (lists: SharedMemberRefs): ((entity: string) => SharedMembers) => {
  const named = lists.flatMap(list => {
    const [first] = list
    if (first === undefined) return []
    const of = first.owner.name
    return [{ of, names: list.map(member => memberKey(member, of, undefined, 'sharedMembers')) }]
  })
  return entity => named.filter(({ of }) => of === entity).map(({ names }) => names)
}

/** What a member holds: a link, the id of a `target` row, or a field's value. */
export type MemberHolds = { readonly target: string } | { readonly field: Schema.Top }

/** The members a store keeps as one value, asked by name. */
export interface MemberNames {
  /** The other names of the value `member` is a name of. */
  readonly others: (member: string) => ReadonlyArray<string>
  /** `members`, and every other name of the values they name, each once. */
  readonly all: (members: Iterable<string>) => ReadonlyArray<string>
}

/** The names `shared` gives each value: every member apart where it is not given. */
export const memberNames = (shared: SharedMembers = []): MemberNames => {
  const known = new Map<string, ReadonlySet<string>>()
  for (const names of shared) {
    // To be one value is an equivalence: a name in two lists makes them one.
    const joined = new Set(names.flatMap(name => [name, ...(known.get(name) ?? [])]))
    for (const name of joined) known.set(name, joined)
  }
  const others = (member: string) => [...(known.get(member) ?? [])].filter(name => name !== member)
  return {
    others,
    all: members => {
      const given = [...members]
      return [...new Set([...given, ...given.flatMap(others)])]
    },
  }
}

/**
 * The members of `fields` that `authorize` lets `principal` read under every name
 * their value has: one it lets out as `label` and holds back as `code` is held back.
 */
export const authorizedFields = <P>(
  {
    authorize,
    sharedMembers,
  }: {
    readonly authorize?:
      | ((principal: P, fields: readonly string[]) => readonly string[])
      | undefined
    readonly sharedMembers?: SharedMembers | undefined
  },
  principal: P,
  fields: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (authorize === undefined) return fields
  const names = memberNames(sharedMembers)
  const permitted = new Set(authorize(principal, names.all(fields)))
  return fields.filter(field => names.all([field]).every(name => permitted.has(name)))
}

/**
 * `values` with each also under its other names, as each holds it: a link by its
 * target's id, a field as its Schema stores it. A value given under two names
 * stays as given under each. Links are read and written as `links` says: as a
 * row holds them (`'key'`, a ref key such as `'User:ada'`), or as the id alone.
 */
export const underEachName = (
  shared: SharedMembers,
  holds: (member: string) => MemberHolds,
  links: 'key' | 'id',
): ((values: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>) => {
  const { others } = memberNames(shared)
  const forms = new Map(
    [...new Set(shared.flat())].map(member => {
      const held = holds(member)
      if ('target' in held) {
        const prefix = links === 'key' ? `${held.target}:` : ''
        return [
          member,
          {
            read: (value: unknown) =>
              typeof value === 'string' ? value.slice(prefix.length) : value,
            write: (value: unknown) =>
              typeof value === 'string' || typeof value === 'number' ? `${prefix}${value}` : value,
          },
        ] as const
      }
      const stored = Schema.is(Schema.toEncoded(held.field))
      return [
        member,
        {
          read: (value: unknown) => value,
          // A link's id is text, where a field of its column may hold the number it writes.
          write: (value: unknown) => {
            const number = Number(value)
            return typeof value === 'string' &&
              !stored(value) &&
              Number.isFinite(number) &&
              String(number) === value &&
              stored(number)
              ? number
              : value
          },
        },
      ] as const
    }),
  )
  return values => {
    const read: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(values))
      for (const other of others(name))
        read[other] = forms.get(other)!.write(forms.get(name)!.read(value))
    return { ...read, ...values }
  }
}
