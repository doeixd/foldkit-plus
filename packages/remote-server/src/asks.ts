/**
 * What an answer tells of members no row of it shows: the order of a query's
 * rows, and which rows a filter of the asker's leaves in; the order of the rows
 * a relation lists.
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

const nameOf = (entity: string, key: string) => JSON.stringify([entity, key])

/** The members `discloses` names, by `nameOf`, as a message shows them. */
const saidOf = (discloses: ReadonlyArray<Disclosed>): ReadonlyMap<string, string> =>
  new Map(discloses.map(({ owner, key }) => [nameOf(owner.name, key), `${owner.name}.${key}`]))

/** The members `said` that `asked` never tells of, as a message shows them. */
const staleIn = (
  said: ReadonlyMap<string, string>,
  asked: ReadonlyArray<Asked>,
): ReadonlyArray<string> => {
  const told = new Set(asked.map(({ entity, key }) => nameOf(entity, key)))
  return [...said].filter(([name]) => !told.has(name)).map(([, shown]) => shown)
}

/** `asked` less what was `said` to be told on purpose. */
const undisclosed = (said: ReadonlyMap<string, string>, asked: ReadonlyArray<Asked>) =>
  asked.filter(({ entity, key }) => !said.has(nameOf(entity, key)))

/**
 * What the lists of `entity`'s relations tell of, by relation: the members each
 * is ordered by, less what its author said it `discloses`. One that tells
 * nothing is left out.
 */
export const relationAsks = (
  entity: { readonly name: string },
  orders: Readonly<Record<string, ReadonlyArray<Asked>>>,
  discloses: ReadonlyArray<Disclosed> = [],
): ReadonlyMap<string, ReadonlyArray<Asked>> => {
  const said = saidOf(discloses)
  const stale = staleIn(said, Object.values(orders).flat())
  if (stale.length > 0) {
    throw new Error(
      `[foldkit-remote-server] the source of ${entity.name} discloses ${stale.join(', ')}, which no relation of it is ordered by or found by; leave it out`,
    )
  }
  return new Map(
    Object.entries(orders)
      .map(([relation, asked]) => [relation, undisclosed(said, asked)] as const)
      .filter(([, asked]) => asked.length > 0),
  )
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
  const said = saidOf(options.discloses ?? [])
  const kept = (asked: ReadonlyArray<Asked>) => undisclosed(said, asked)
  const all: ReadonlyArray<Asked> = [
    ...(body === undefined ? [] : askedMembers(body.where, body.orderBy)),
    ...(typeof order === 'function' ? [] : order),
  ]
  // An order chosen per request is known only then, so what is said of it cannot be stale here.
  if (typeof order !== 'function') {
    const stale = staleIn(said, all)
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
