/**
 * What a write did to the lists the client holds: given one change and one
 * loaded connection, whether the connection is still right as it stands.
 *
 * Pure, and asked once per connection a write could touch. The answer is never
 * a guess: a connection kept must be provably unchanged in which rows it holds
 * and in what order, a connection placed is the client's exact deduction of
 * what the server now lists, and everything else is invalidated, with the
 * reason, for the read entry to fetch again.
 *
 * Membership is judged by the query's body, as a live insert is
 * (`belongsEncoded`), and position by its declared order (`placeIn`), when
 * the order is placeable. A body that names no order leaves it to the server,
 * by fields the client cannot see, so any change to a row it holds
 * invalidates it.
 */
import {
  Query as Relational,
  dependenciesOf,
  type AnyQuery,
  type ExprContext,
  type MemoryOperators,
  type OneRelation,
  type OrderTerm,
} from 'foldkit-entity'
import { edge, hasNext, hasPrevious, isGapped, items, type Connection } from './connection.js'
import { RowPlace, placeIn, withEdge, withoutEdge } from './placement.js'
import { Data, Match, Option } from 'effect'
import { pathsOverlap } from '@doeixd/metakit/graph/match'
import type { ListQuery, Lists } from './capability.js'
import { belongsEncoded, type BelongsOptions } from './matching.js'
import type { RemoteModel } from './model.js'
import type { ConnectionSpec, QueryDescriptor } from './query.js'
import { entityKey, type EntityKey, type EntityStore } from './store.js'
import { entityKeyPrefix } from './storeKey.js'
import { EntityChange } from './changes.js'

export { EntityChange, changesOf } from './changes.js'

/**
 * What a change does to a connection: nothing it shows, a change the client
 * places itself (`Placed`, the connection as it now is), or a change it
 * cannot place, for its read entry to fetch again.
 */
export type Impact = Data.TaggedEnum<{
  Kept: {}
  Placed: { readonly connection: Connection }
  Invalidated: { readonly reason: string }
}>
export const Impact = Data.taggedEnum<Impact>()

/** A loaded connection, as impact needs it. */
export interface HeldConnection {
  readonly descriptor: QueryDescriptor<string, unknown, unknown>
  /** The connection's input, encoded, as its identity carries it. */
  readonly encoded: Readonly<Record<string, unknown>>
  /** The rows it shows now, overlays included. */
  readonly holds: ReadonlySet<EntityKey>
  /** Its pages as the server sent them, which a placement edits. */
  readonly connection: Connection
  /** The members its Entity's server filters rows by under a rule the client does not run. */
  readonly filtered: ReadonlyArray<string>
}

const kept = Impact.Kept()

/**
 * What a body's paths, exists and paths from the viewer read beyond the
 * fields of the row judged: `own`, the links of that row a path starts from,
 * which a change re-judges for that row alone; `others`, by Entity name, the
 * members they read in other rows, a change to any of which may move any row
 * of the list.
 */
interface Reached {
  readonly own: ReadonlySet<string>
  /** Row read paths `[entity, field]` (or `[entity]` when server-ordered) on `body.entity`. */
  readonly ownPaths: ReadonlyArray<ReadonlyArray<string>>
  /** Row read paths `[entity, field]` read through other rows (paths, exists, viewer paths). */
  readonly otherPaths: ReadonlyArray<ReadonlyArray<string>>
  /** All row read paths of `body` (`ownPaths` + `otherPaths`). */
  readonly allPaths: ReadonlyArray<ReadonlyArray<string>>
}

const reachedBy = new WeakMap<AnyQuery, Reached>()

const reachedOf = (body: AnyQuery): Reached => {
  const known = reachedBy.get(body)
  if (known !== undefined) return known
  const own = new Set<string>()
  const others = new Map<string, Set<string>>()
  const other = (entity: string, key: string) => {
    const keys = others.get(entity) ?? new Set<string>()
    keys.add(key)
    others.set(entity, keys)
  }
  /** Relations followed from the judged row: the first is its own link, the rest other rows'. */
  const fromRow = (via: ReadonlyArray<OneRelation>) =>
    via.forEach((relation, index) =>
      index === 0 ? own.add(relation.key) : other(relation.owner.name, relation.key),
    )
  const deps = Relational.dependencies(body)
  for (const reach of deps.reaches)
    Match.value(reach).pipe(
      Match.tagsExhaustive({
        Path: path => {
          fromRow(path.via)
          other(path.field.owner.name, path.field.key)
        },
        Exists: exists => {
          fromRow(exists.via)
          other(exists.relation.owner.name, exists.relation.key)
          Option.map(exists.where, where =>
            dependenciesOf(where).fields.forEach(field => other(field.entity, field.key)),
          )
        },
        ViewerPath: path => {
          for (const relation of path.via) other(relation.owner.name, relation.key)
          other(path.field.owner.name, path.field.key)
        },
      }),
    )
  const ownKeys = new Set<string>(['id', ...own])
  for (const field of deps.fields) {
    if (field.entity === body.entity.name) ownKeys.add(field.key)
  }
  const ownPaths: Array<ReadonlyArray<string>> =
    body.orderBy.length === 0
      ? [[body.entity.name]]
      : [...ownKeys].map(key => [body.entity.name, key])
  const otherPaths: Array<ReadonlyArray<string>> = []
  for (const [entity, keys] of others) {
    for (const key of keys) otherPaths.push([entity, key])
  }
  const allPaths: ReadonlyArray<ReadonlyArray<string>> = [...ownPaths, ...otherPaths]
  const reached: Reached = { own, ownPaths, otherPaths, allPaths }
  reachedBy.set(body, reached)
  return reached
}

const changeWritePaths = (change: EntityChange): ReadonlyArray<ReadonlyArray<string>> =>
  EntityChange.match(change, {
    Deleted: () => [[change.entity]],
    Changed: ({ fields, created }) =>
      created ? [[change.entity]] : fields.map(field => [change.entity, field]),
  })

const pathsMatch = (
  writes: ReadonlyArray<ReadonlyArray<string>>,
  reads: ReadonlyArray<ReadonlyArray<string>>,
): boolean => writes.some(w => reads.some(r => pathsOverlap(w, r)))

interface HeldReader {
  readonly identity: string
  readonly query: ListQuery
  readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
}

const heldIndexBy = new WeakMap<
  Lists,
  WeakMap<RemoteModel['connections'], ReadonlyArray<HeldReader>>
>()

const heldIndexOf = (lists: Lists, connections: RemoteModel['connections']) => {
  let byConnections = heldIndexBy.get(lists)
  if (byConnections === undefined) heldIndexBy.set(lists, (byConnections = new WeakMap()))
  const known = byConnections.get(connections)
  if (known !== undefined) return known

  const built: HeldReader[] = []
  for (const identity of Object.keys(connections)) {
    const registered = lists.queryOf(identity)
    if (Option.isNone(registered)) continue
    const query = registered.value
    const body = query.descriptor.body
    let reads: HeldReader['reads'] = Option.none()
    if (body !== undefined) {
      const paths = reachedOf(body).allPaths
      try {
        Relational.orderFor(body, query.encoded)
        reads = Option.some([...paths, ...query.filtered.map(field => [body.entity.name, field])])
      } catch {
        // An invalid chosen order must still be reported by impactOn.
        reads = Option.some([...paths, [body.entity.name]])
      }
    }
    built.push({ identity, query, reads })
  }
  byConnections.set(connections, built)
  return built
}

/**
 * Which changes each held query must judge. A query with no body can read
 * any row, so it receives all changes.
 */
export const affectedQueries = (
  lists: Lists,
  connections: RemoteModel['connections'],
  changes: ReadonlyArray<EntityChange>,
) => {
  const writes = changes.map(change => ({ change, paths: changeWritePaths(change) }))
  return heldIndexOf(lists, connections).flatMap(({ identity, query, reads }) => {
    const judged = Option.match(reads, {
      onNone: () => changes,
      onSome: paths =>
        writes.filter(write => pathsMatch(write.paths, paths)).map(write => write.change),
    })
    return judged.length === 0 ? [] : [{ identity, query, changes: judged }]
  })
}

/**
 * Whether `change` writes what `body` reads through another row: a row a path
 * reaches, or one an exists counts, made, deleted or changed in what is read
 * of it. Any row of the list may have moved.
 */
export const readsThrough = (body: AnyQuery, change: EntityChange): boolean => {
  const otherPaths = reachedOf(body).otherPaths
  if (otherPaths.length === 0) return false
  return pathsMatch(changeWritePaths(change), otherPaths)
}

/**
 * `connection`'s pages judged again by its body over `store`, after a change
 * `readsThrough` names: a row it shows that the body no longer admits leaves,
 * and a row the store holds that it now admits joins where the order puts
 * it. A row the store cannot judge, or a joining row it cannot place, is left
 * as it was, and none joins a list its server filters by a rule the client
 * does not run. Never complete: a row the store lacks may have joined too.
 * An exists is decided over the lists held whole (`options.whole`).
 */
export const rejudged = (
  connection: HeldConnection,
  store: EntityStore,
  options: BelongsOptions & { readonly operators: MemoryOperators },
): Connection => {
  const { descriptor, encoded, holds } = connection
  const { operators } = options
  const body = descriptor.body
  let pages = connection.connection
  if (body === undefined) return pages
  const belongs = (key: EntityKey) => belongsEncoded(store, descriptor, encoded, key, options)
  for (const held of items(pages))
    if (belongs(entityKey(held.ref.entity, held.ref.id)) === 'no')
      pages = withoutEdge(pages, held.key)
  if (connection.filtered.length > 0) return pages
  const entity = body.entity.name
  const prefix = entityKeyPrefix(entity)
  for (const key of Object.keys(store)) {
    if (!key.startsWith(prefix) || holds.has(key) || belongs(key) !== 'yes') continue
    const joined = edge({ entity, id: key.slice(prefix.length) })
    RowPlace.$match(placeIn(store, pages, body, encoded, key, operators), {
      Before: place => void (pages = withEdge(pages, joined, place)),
      End: place => void (pages = withEdge(pages, joined, place)),
      Outside: () => undefined,
      Unknown: () => undefined,
    })
  }
  return pages
}

/** Whether two versions of a list hold the same rows in the same order, segment by segment. */
const sameOrder = (left: Connection, right: Connection): boolean =>
  left.segments.length === right.segments.length &&
  left.segments.every((segment, index) => {
    const other = right.segments[index]!.edges
    return (
      segment.edges.length === other.length &&
      segment.edges.every((edge, position) => edge.key === other[position]!.key)
    )
  })

/**
 * What `change` does to `connection`, judged against `store`, the store after
 * the write, through the changed row alone: what a change to what the body
 * reads through other rows does to the rest of the list is `rejudged`'s.
 */
export const impactOn = (
  connection: HeldConnection,
  store: EntityStore,
  change: EntityChange,
  operators: MemoryOperators,
  /** What a body's `Expr.viewer` and `Expr.now` read; see `MatchingOptions.context`. */
  context?: ExprContext | undefined,
): Impact => {
  const { descriptor } = connection
  const body = descriptor.body
  // What a list with no body reads only its server knows: another Entity's row
  // as well as its own (#477), so a change to any row may move it.
  if (body === undefined) {
    return Impact.Invalidated({
      reason: `query "${descriptor.name}" declares no body, so what it reads is unknown`,
    })
  }
  const reached = reachedOf(body)
  if (body.entity.name !== change.entity) return kept
  return EntityChange.match(change, {
    // A deletion leaves every list through its tombstone; nothing to fetch.
    Deleted: () => kept,
    Changed: ({ fields, created }) => {
      const key = entityKey(change.entity, change.id)
      const held = connection.holds.has(key)
      // The server lists only the rows its read rules admit, and the client
      // runs none of them: a row this list does not hold may have joined it
      // on a change to what those rules read, which only the server can say.
      const ruled = fields.find(field => connection.filtered.includes(field))
      if (!held && ruled !== undefined) {
        return Impact.Invalidated({
          reason: `${key} changed "${ruled}", which the server's read rule for ${change.entity} filters on`,
        })
      }
      const roles = Relational.dependencies(body)
      const touches = (keys: ReadonlyArray<{ readonly key: string }>) =>
        keys.some(field => fields.includes(field.key))
      // The order this list was read in: a chosen order is the field its own
      // input names, not every field it could have named.
      let order: ReadonlyArray<OrderTerm>
      try {
        order = Relational.orderFor(body, connection.encoded)
      } catch {
        return Impact.Invalidated({
          reason: `"${descriptor.name}" was read in an order its body does not offer`,
        })
      }

      if (held && body.orderBy.length === 0) {
        return Impact.Invalidated({
          reason: `${key} changed, and "${descriptor.name}" is ordered by the server, by fields its body does not name`,
        })
      }
      if (
        !created &&
        !pathsMatch(
          fields.map(field => [change.entity, field]),
          reached.ownPaths,
        )
      ) {
        return kept
      }
      const pages = connection.connection
      const reorders = touches(dependenciesOf(...order).fields)
      const refilters = touches(roles.predicate) || fields.some(field => reached.own.has(field))
      // A row the list does not hold can join it: one new to the client,
      // whatever the list filters on, and one whose order moved it in from
      // rows the list has not loaded.
      const unloaded = hasPrevious(pages) || hasNext(pages) || isGapped(pages)
      const joins = !held && (created || (reorders && unloaded))
      if (!(held && reorders) && !refilters && !joins) return kept

      // A held row whose order alone changed still matches.
      const belongs =
        held && !refilters
          ? 'yes'
          : belongsEncoded(store, descriptor, connection.encoded, key, { operators, context })
      if (belongs === 'unknown') {
        return Impact.Invalidated({
          reason: `${key} changed a field "${descriptor.name}" filters on, and the client cannot judge it`,
        })
      }
      // Not held and still not matching, or held and still matching where it was.
      if (!held && belongs === 'no') return kept
      if (held && belongs === 'yes' && !reorders) return kept

      // The list's rows, or their order, changed: placed where the client can.
      const inPages = pages.segments.some(segment => segment.edges.some(edge => edge.key === key))
      if (held && !inPages) {
        return Impact.Invalidated({
          reason: `${key} is shown in "${descriptor.name}" by an overlay, which a placement does not move`,
        })
      }
      // Leaving is exact whatever the order: membership is the body's.
      if (belongs === 'no') return Impact.Placed({ connection: withoutEdge(pages, key) })
      /** The row where `place` says; the list as it was when that is where it already stood. */
      const placedAt = (place: Extract<RowPlace, { readonly _tag: 'Before' | 'End' }>) => {
        const next = withEdge(
          withoutEdge(pages, key),
          edge({ entity: change.entity, id: change.id }),
          place,
        )
        return sameOrder(pages, next) ? kept : Impact.Placed({ connection: next })
      }
      return RowPlace.$match(placeIn(store, pages, body, connection.encoded, key, operators), {
        Before: placedAt,
        End: placedAt,
        // It belongs to rows not loaded: gone from these, if they showed it.
        Outside: () => (held ? Impact.Placed({ connection: withoutEdge(pages, key) }) : kept),
        Unknown: ({ reason }) =>
          Impact.Invalidated({
            reason: `${key} ${held ? 'moved in' : 'joined'} "${descriptor.name}", and cannot be placed: ${reason}`,
          }),
      })
    },
  })
}
