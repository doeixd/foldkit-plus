/**
 * What a query's answer tells of members no row of it shows: the order of its
 * rows, and which rows a filter of the asker's leaves in.
 */
import { askedMembers, Query, type AnyQuery, type AskedMember } from 'foldkit-entity'

/** A member an answer tells of. `key` is as the source of `entity` serves it. */
export type Asked = Pick<AskedMember, 'entity' | 'key' | 'by' | 'reached' | 'chosen'>

/** A member named as told on purpose: an Entity's field, or a relation of it. */
export interface Disclosed {
  readonly owner: { readonly name: string }
  readonly key: string
}

/** What a query's answers tell of, less what its author said it `discloses`. */
export interface QueryAsks<P> {
  /** Of any request: every filter's members, and those of every order it offers. */
  readonly members: ReadonlyArray<Asked>
  /** Of one request: what its input orders by, and what it compares with that input. */
  readonly of: (input: unknown, principal: P) => ReadonlyArray<Asked>
  /** Whether it may be ordered by a member it discloses, whose value no cursor may then hold. */
  readonly ordersByDisclosed: boolean
}

export const queryAsks = <P>(
  query: { readonly name: string; readonly body?: AnyQuery | undefined },
  options: {
    readonly discloses?: ReadonlyArray<Disclosed> | undefined
    /** The order of a source that gives its own, with no body to read it from. */
    readonly order?: ReadonlyArray<Asked> | ((input: unknown, principal: P) => ReadonlyArray<Asked>)
  } = {},
): QueryAsks<P> => {
  const { body } = query
  const { order = [] } = options
  const nameOf = (entity: string, key: string) => JSON.stringify([entity, key])
  const said = new Map(
    (options.discloses ?? []).map(({ owner, key }) => [
      nameOf(owner.name, key),
      `${owner.name}.${key}`,
    ]),
  )
  const kept = (asked: ReadonlyArray<Asked>) =>
    asked.filter(({ entity, key }) => !said.has(nameOf(entity, key)))
  const all: ReadonlyArray<Asked> = [
    ...(body === undefined ? [] : askedMembers(body.where, body.orderBy)),
    ...(typeof order === 'function' ? [] : order),
  ]
  // An order chosen per request is known only then, so what is said of it cannot be stale here.
  if (typeof order !== 'function') {
    const told = new Set(all.map(({ entity, key }) => nameOf(entity, key)))
    const stale = [...said].filter(([name]) => !told.has(name)).map(([, shown]) => shown)
    if (stale.length > 0) {
      throw new Error(
        `[foldkit-remote-server] query "${query.name}" discloses ${stale.join(', ')}, which it neither orders nor filters by; leave it out`,
      )
    }
  }
  const members = kept(all)
  const compared = members.filter(({ by, chosen }) => by === 'Filter' && chosen)
  const orderOf = (input: unknown, principal: P): ReadonlyArray<Asked> => {
    if (typeof order === 'function') return order(input, principal)
    if (body === undefined) return order
    try {
      return askedMembers([], Query.orderFor(body, input as Readonly<Record<string, unknown>>))
    } catch {
      // It names no order offered, which running it refuses in its own words.
      return []
    }
  }
  return {
    members,
    of: (input, principal) => [...compared, ...kept(orderOf(input, principal))],
    ordersByDisclosed:
      typeof order === 'function'
        ? said.size > 0
        : all.some(({ by, entity, key }) => by === 'Order' && said.has(nameOf(entity, key))),
  }
}
