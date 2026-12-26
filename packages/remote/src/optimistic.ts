/**
 * Optimistic layers. Pending changes are held as ordered layers over a base
 * store and as overlays over a connection; the visible value is recomputed, never
 * patched with inverses. Settling is remove-the-layer, so overlapping layers
 * rebase for free.
 */
import { Match, Option } from 'effect'
import { Node } from '@doeixd/metakit'
import {
  Operators,
  QueryEvaluateError,
  Write,
  type EntityRef,
  type MemoryOperators,
} from 'foldkit-entity'
import { applyCombine, type ReplayForeign } from './replay.js'
import { type Connection, type Edge, edge, items } from './connection.js'
import { connectionIdentity, type ConnectionIdentity } from './capability.js'
import {
  reconcileMutation,
  type MutationAnswer,
  type MutationState,
  type NormalizedPatch,
  type PendingDelete,
  type PendingPatch,
} from './ledger.js'
import { overKept, unincluded, type Kept } from './kept.js'
import * as ConnectionChangeMembers from './connectionChangeMembers.js'
import { put } from './record.js'
import { isPatch } from './shown.js'
import {
  entityKey,
  isTombstone,
  tombstone,
  writeEntities,
  type EntityEntry,
  type EntityKey,
  type EntityStore,
} from './store.js'

export {
  addOverlay,
  connectionIdentity,
  emptyOptimistic,
  type ConnectionIdentity,
} from './capability.js'

export interface EntityLayer {
  readonly id: string
  readonly patches: ReadonlyArray<PendingPatch>
  /** Rows it deletes. A delete wins over every layer's patch of its row, as in an answer. */
  readonly deletes: ReadonlyArray<PendingDelete>
  /**
   * Who the operation was predicted for (`Remote.make`'s viewer when it
   * started): what a list body's `Expr.viewer` reads when the client places
   * the rows this layer changes. None for a preview with no operation.
   */
  readonly viewer: Option.Option<EntityRef>
}

/**
 * Edges placed outside a connection's server-known region (`prepend`,
 * `append`) or hidden from it (`remove`), owned by the request or live event
 * that produced them.
 */
export interface ConnectionOverlay {
  readonly id: string
  readonly connection: string
  readonly edges: ReadonlyArray<Edge>
  readonly position: 'prepend' | 'append' | 'remove'
}

/** A connection change a request makes optimistically or a mutation result confirms. */
export type ConnectionChange =
  | {
      readonly _tag: 'Insert'
      readonly connection: string
      readonly position: 'prepend' | 'append'
      readonly edge: Edge
    }
  | { readonly _tag: 'Remove'; readonly connection: string; readonly edge: Edge }

/** What a request changes before the server answers: entity patches, deletions and connection changes. */
export type OptimisticOperation = PendingPatch | PendingDelete | ConnectionChange

const toOverlays = (id: string, changes: ReadonlyArray<ConnectionChange>): ConnectionOverlay[] =>
  changes.map(change => ({
    id,
    connection: change.connection,
    edges: [change.edge],
    position: Match.valueTags(change, {
      Insert: ({ position }) => position,
      Remove: () => 'remove' as const,
    }),
  }))

const change = (
  connection: ConnectionIdentity,
  ref: { readonly entity: string; readonly id: string },
  position: 'prepend' | 'append' | 'remove',
): ConnectionChange =>
  position === 'remove'
    ? { _tag: 'Remove', connection: connectionIdentity(connection), edge: edge(ref) }
    : { _tag: 'Insert', connection: connectionIdentity(connection), position, edge: edge(ref) }

/** `ConnectionChange.prepend`: show `ref` at the front of the connection until the request settles. */
export const prependChange = (
  connection: ConnectionIdentity,
  ref: { readonly entity: string; readonly id: string },
): ConnectionChange => change(connection, ref, 'prepend')

/** `ConnectionChange.append`: show `ref` at the end of the connection until the request settles. */
export const appendChange = (
  connection: ConnectionIdentity,
  ref: { readonly entity: string; readonly id: string },
): ConnectionChange => change(connection, ref, 'append')

/** `ConnectionChange.remove`: hide `ref` from the connection until the request settles. */
export const removeChange = (
  connection: ConnectionIdentity,
  ref: { readonly entity: string; readonly id: string },
): ConnectionChange => change(connection, ref, 'remove')

// Constructors for connection changes: what a request shows optimistically
// (`MutateOptions.optimistic`) and what a mutation source reports it made
// (`MutationOutcome.connections`). A namespace, not an object, so a page keeps
// only the members it reads (rule 29); exported under the type's name.
export { ConnectionChangeMembers as ConnectionChange }

/**
 * Applies a request's operations: its patches and deletions become one layer
 * and its connection changes become overlays, all owned by `requestId` so
 * settling removes every one of them together.
 */
export const beginOptimistic = (
  optimistic: OptimisticState,
  requestId: string,
  operations: ReadonlyArray<OptimisticOperation>,
  viewer: Option.Option<EntityRef> = Option.none(),
): OptimisticState => {
  const patches: PendingPatch[] = []
  const deletes: PendingDelete[] = []
  const changes: ConnectionChange[] = []
  for (const operation of operations) {
    if (isPatch(operation)) {
      patches.push(operation)
      continue
    }
    Match.valueTags(operation, {
      Delete: pending => deletes.push(pending),
      Insert: change => changes.push(change),
      Remove: change => changes.push(change),
    })
  }
  if (patches.length === 0 && deletes.length === 0 && changes.length === 0) return optimistic
  return {
    layers:
      patches.length === 0 && deletes.length === 0
        ? optimistic.layers
        : [...optimistic.layers, { id: requestId, patches, deletes, viewer }],
    overlays:
      changes.length === 0
        ? optimistic.overlays
        : [...optimistic.overlays, ...toOverlays(requestId, changes)],
  }
}

/**
 * Replaces a request's overlays with the server-confirmed changes, owned by
 * `id`, in the position the request's overlays held, so a confirmed edge keeps
 * its place among other pending inserts.
 */
const confirm = (
  optimistic: OptimisticState,
  requestId: string,
  id: string,
  changes: ReadonlyArray<ConnectionChange>,
): OptimisticState => {
  const at = optimistic.overlays.findIndex(overlay => overlay.id === requestId)
  if (at === -1 && changes.length === 0) return optimistic
  const confirmed = toOverlays(id, changes)
  const others = optimistic.overlays.filter(overlay => overlay.id !== requestId)
  return {
    ...optimistic,
    overlays:
      at === -1
        ? [...others, ...confirmed]
        : [...others.slice(0, at), ...confirmed, ...others.slice(at)],
  }
}

/** Pending entity layers and connection overlays over the base store. */
export interface OptimisticState {
  readonly layers: ReadonlyArray<EntityLayer>
  readonly overlays: ReadonlyArray<ConnectionOverlay>
}

export const addLayer = (optimistic: OptimisticState, layer: EntityLayer): OptimisticState => ({
  ...optimistic,
  layers: [...optimistic.layers, layer],
})

export const removeLayer = (optimistic: OptimisticState, id: string): OptimisticState => {
  const layers = optimistic.layers.filter(layer => layer.id !== id)
  return layers.length === optimistic.layers.length ? optimistic : { ...optimistic, layers }
}

export const removeOverlay = (optimistic: OptimisticState, id: string): OptimisticState => {
  const overlays = optimistic.overlays.filter(overlay => overlay.id !== id)
  return overlays.length === optimistic.overlays.length ? optimistic : { ...optimistic, overlays }
}

/**
 * Base store with every layer applied in order. Later layers win. A patch is
 * not news from the server, so it keeps the date of the value under it; an
 * entity only a request holds (a temporary id) is not the server's to age, and
 * is dated `Infinity`, so freshness never plans or times it. A row a layer
 * deletes is a tombstone over all of them. A patch over a row the server
 * holds deleted shows it, as a create of a row known absent does; a patch a
 * later request's delete settled is taken out of its layer (`settleSuccess`).
 */
export const visibleStore = (
  base: EntityStore,
  optimistic: OptimisticState,
  kept: Kept,
  operators: MemoryOperators = Operators.kernel,
  foreign?: ReplayForeign,
): EntityStore =>
  [...pendingDeletes(optimistic)].reduce(
    tombstone,
    writeEntities(
      base,
      resolvedPatches(base, optimistic, kept, operators, foreign)
        .filter(patch => Object.keys(patch.values).length > 0)
        .map(patch => {
          const key = entityKey(patch.entity, patch.id)
          const under = base[key]
          return {
            key,
            values: patch.values,
            updatedAt: under === undefined || under.tombstone ? Infinity : under.updatedAt,
            // A pending write is no read: the row stays as fresh as the server last made it.
            oldestAt: under === undefined || under.tombstone ? Infinity : under.oldestAt,
          }
        }),
    ),
  )

const pendingDeletes = (optimistic: OptimisticState): ReadonlySet<EntityKey> =>
  new Set(
    optimistic.layers.flatMap(layer => layer.deletes.map(gone => entityKey(gone.entity, gone.id))),
  )

/**
 * The store a read plans over: the visible store, except that a row the
 * server holds is planned by what the server holds of it, so a field only a
 * layer shows is still fetched. Its values stay the visible ones, so a
 * relation a layer points elsewhere is followed where it points. A row only a
 * request holds and a row a layer deletes are planned as shown; the first is
 * then left out of the read (`heldOnlyByRequests`).
 */
export const plannedStore = (
  base: EntityStore,
  visible: EntityStore,
  optimistic: OptimisticState,
): EntityStore => {
  let next: Record<EntityKey, EntityEntry> | undefined
  for (const layer of optimistic.layers)
    for (const patch of layer.patches) {
      const key = entityKey(patch.entity, patch.id)
      const under = base[key]
      const shown = visible[key]
      if (under === undefined || under.tombstone || shown === undefined || shown.tombstone) continue
      next ??= { ...visible }
      next[key] = { ...under, values: shown.values }
    }
  return next ?? visible
}

/**
 * The rows only a pending request holds: a layer shows each over a row the
 * server holds nothing of (never read, or read as absent). A read of one is
 * not sent. The server has nothing for it until the request lands, so it would
 * answer "absent", which leaves the plan as it was. Once the answer lands
 * the plan would also be unchanged, so the read entry would never restart and
 * a field the answer omits (a guard's `may`) would never be fetched. Left out
 * now, the row's missing fields enter the plan when its answer lands, and that
 * change starts the read.
 */
export const heldOnlyByRequests = (
  base: EntityStore,
  optimistic: OptimisticState,
): ReadonlySet<EntityKey> => {
  const held = new Set<EntityKey>()
  for (const layer of optimistic.layers)
    for (const patch of layer.patches) {
      const key = entityKey(patch.entity, patch.id)
      const under = base[key]
      if (under === undefined || under.tombstone) held.add(key)
    }
  return held
}

/**
 * Whether a list hides a row: the store holds it deleted, or a pending layer
 * deletes it. Read from the server's store, not the visible one, where a
 * pending patch over a deleted row clears its tombstone.
 */
const tombstonesCache = new WeakMap<EntityStore, boolean>()

const hasTombstones = (store: EntityStore): boolean => {
  let found = tombstonesCache.get(store)
  if (found === undefined) {
    found = false
    for (const key in store) {
      if (Object.hasOwn(store, key) && store[key]!.tombstone) {
        found = true
        break
      }
    }
    tombstonesCache.set(store, found)
  }
  return found
}

const connectionKeysCache = new WeakMap<Connection, ReadonlySet<string>>()

const connectionKeysOf = (connection: Connection): ReadonlySet<string> => {
  let keys = connectionKeysCache.get(connection)
  if (keys === undefined) {
    const set = new Set<string>()
    for (const segment of connection.segments) {
      for (const edge of segment.edges) set.add(edge.key)
    }
    keys = set
    connectionKeysCache.set(connection, keys)
  }
  return keys
}

export const goneIn = (
  store: EntityStore,
  optimistic: OptimisticState,
): ((key: EntityKey) => boolean) => {
  const deleted = pendingDeletes(optimistic)
  const none = deleted.size === 0 && !hasTombstones(store)
  const check = (key: EntityKey): boolean =>
    none ? false : deleted.has(key) || isTombstone(store, key)
  if (none) (check as { none?: boolean }).none = true
  return check
}

/**
 * Every pending patch in order, each amount added and each computed field
 * worked out over the row under it (the store's, a field `kept` says a live
 * patch wrote as it was before, and earlier layers over it) by `Write.apply`;
 * a field a read wrote that may include the write is left as the read gave it.
 * With the client's table (the kernel's when not
 * given). A prediction, so only over
 * what the client holds: a field it has not read, an amount over anything
 * but a number, or a computation by an operator its table lacks keeps what
 * it shows until the server answers.
 */
export const resolvedPatches = (
  base: EntityStore,
  optimistic: OptimisticState,
  kept: Kept,
  operators: MemoryOperators = Operators.kernel,
  foreign?: ReplayForeign,
): ReadonlyArray<NormalizedPatch> => {
  const shown = new Map<EntityKey, Record<string, unknown>>()
  // Fields an earlier layer could not work out: what the store holds for one is
  // not what the row before a later layer holds, so nothing reading it is predicted.
  const unsure = new Map<EntityKey, ReadonlySet<string>>()
  return optimistic.layers.flatMap(layer =>
    layer.patches.map(({ adds, combines, computes, ...patch }) => {
      const key = entityKey(patch.entity, patch.id)
      const earlier = shown.get(key) ?? {}
      const unknown = new Set(
        [...(unsure.get(key) ?? [])].filter(field => !Object.hasOwn(patch.values, field)),
      )
      const values: Record<string, unknown> = { ...patch.values }
      // A tombstone holds no values; what the store holds, with what earlier layers show over it.
      // A field a live patch wrote while this was pending is worked out over what it held
      // before, since the patch may be this write's own echo (#498).
      const row = Object.fromEntries(
        Object.entries({
          ...overKept(base[key]?.values ?? {}, kept.get(key), layer.id),
          ...earlier,
        }).filter(([field]) => !unknown.has(field)),
      )
      const moved = {
        values: {},
        increments: unincluded(adds, kept.get(key), layer.id),
        assignments: unincluded(computes, kept.get(key), layer.id),
      }
      const predicted = predicting(() => Write.apply(row, moved, { operators }))
      for (const field of [...Object.keys(moved.increments), ...Object.keys(moved.assignments)]) {
        if (predicted !== undefined && !predicted.unknown.includes(field)) {
          put(values, field, predicted.row[field])
          unknown.delete(field)
        } else {
          unknown.add(field)
        }
      }
      const combinedFields = unincluded(combines, kept.get(key), layer.id)
      for (const [field, spec] of Object.entries(combinedFields)) {
        const next = Object.hasOwn(row, field)
          ? applyCombine(foreign, spec.op, row[field], spec.value)
          : Option.none()
        if (Option.isSome(next)) {
          put(values, field, next.value)
          unknown.delete(field)
        } else {
          unknown.add(field)
        }
      }
      shown.set(key, { ...earlier, ...values })
      unsure.set(key, unknown)
      return { ...patch, values }
    }),
  )
}

/** A prediction, or none where an operator refuses the row it is given: the server will answer. */
const predicting = <A>(predict: () => A): A | undefined => {
  try {
    return predict()
  } catch (error) {
    if (error instanceof QueryEvaluateError) return undefined
    throw error
  }
}

/**
 * A fresh page is newer than any settled overlay it covers: an edge the page
 * carries no longer needs an insert overlay, and a `remove` overlay hiding it
 * is stale (the server says it is back). A pending request's overlays are
 * left alone; they settle with the request.
 */
export const pruneOverlays = (
  optimistic: OptimisticState,
  connection: string,
  covered: ReadonlySet<string>,
  pending: ReadonlySet<string>,
): OptimisticState => {
  let changed = false
  const overlays = optimistic.overlays.flatMap(overlay => {
    if (overlay.connection !== connection || pending.has(overlay.id)) return [overlay]
    const edges = overlay.edges.filter(edge => !covered.has(edge.key))
    // An overlay a live remove emptied goes too: it shows nothing.
    if (edges.length > 0 && edges.length === overlay.edges.length) return [overlay]
    changed = true
    return edges.length === 0 ? [] : [{ ...overlay, edges }]
  })
  return changed ? { ...optimistic, overlays } : optimistic
}

/** Everything a request owns: its layer and its overlays. */
const release = (optimistic: OptimisticState, requestId: string): OptimisticState =>
  removeOverlay(removeLayer(optimistic, requestId), requestId)

/**
 * Applies a result idempotently and releases the request's layer and overlays:
 * a later layer re-wins on rebase. Confirmed connection changes are recorded
 * once per request, as overlays the request no longer owns.
 */
export const settleSuccess = (
  base: EntityStore,
  optimistic: OptimisticState,
  state: MutationState,
  requestId: string,
  answer: MutationAnswer & {
    /** Connection changes the server confirmed; they replace the request's own. */
    readonly connections?: ReadonlyArray<ConnectionChange> | undefined
  },
): {
  readonly store: EntityStore
  readonly state: MutationState
  readonly optimistic: OptimisticState
  readonly applied: ReadonlyArray<NormalizedPatch>
} => {
  const reconciled = reconcileMutation(base, state, requestId, answer)
  return {
    store: reconciled.store,
    state: reconciled.state,
    applied: reconciled.applied,
    optimistic: state.applied.has(requestId)
      ? release(optimistic, requestId)
      : superseded(
          confirm(
            removeLayer(optimistic, requestId),
            requestId,
            `confirmed:${requestId}`,
            answer.connections ?? [],
          ),
          state,
          requestId,
          (answer.deleted ?? [])
            .map(gone => entityKey(gone.entity, gone.id))
            .filter(key => isTombstone(reconciled.store, key)),
          reconciled.applied,
        ),
  }
}

/**
 * The layers without what `requestId`'s answer settled, in each request
 * started before it: the server ran those first, so the answer is the last
 * word, and their answers will not bring it back. A row it deleted loses
 * those patches whole, or the row would show as a stub that reads `Initial`.
 * A field it wrote loses only that field's patch, or an earlier edit still
 * pending would show over a later one the server confirmed already.
 */
const superseded = (
  optimistic: OptimisticState,
  state: MutationState,
  requestId: string,
  deleted: ReadonlyArray<EntityKey>,
  written: ReadonlyArray<NormalizedPatch>,
): OptimisticState => {
  const at = state.order.get(requestId)
  if (at === undefined || (deleted.length === 0 && written.length === 0)) return optimistic
  const gone = new Set(deleted)
  const fieldsOf = new Map<EntityKey, Set<string>>()
  for (const patch of written) {
    const key = entityKey(patch.entity, patch.id)
    fieldsOf.set(key, new Set([...(fieldsOf.get(key) ?? []), ...Object.keys(patch.values)]))
  }
  let changed = false
  const layers = optimistic.layers.map(layer => {
    const started = state.order.get(layer.id)
    if (started === undefined || started > at) return layer
    const patches = layer.patches.flatMap(patch => {
      const key = entityKey(patch.entity, patch.id)
      if (gone.has(key)) return []
      const settled = fieldsOf.get(key)
      if (settled === undefined) return [patch]
      const kept = {
        ...patch,
        values: withoutFields(patch.values, settled),
        ...(patch.adds === undefined ? {} : { adds: withoutFields(patch.adds, settled) }),
        ...(patch.combines === undefined
          ? {}
          : { combines: withoutFields(patch.combines, settled) }),
        ...(patch.computes === undefined
          ? {}
          : { computes: withoutFields(patch.computes, settled) }),
      }
      const empty =
        Object.keys(kept.values).length === 0 &&
        Object.keys(kept.adds ?? {}).length === 0 &&
        Object.keys(kept.combines ?? {}).length === 0 &&
        Object.keys(kept.computes ?? {}).length === 0
      return empty ? [] : [kept]
    })
    const same =
      patches.length === layer.patches.length &&
      patches.every((patch, index) => patch === layer.patches[index])
    if (same) return layer
    changed = true
    return { ...layer, patches }
  })
  return changed ? { ...optimistic, layers } : optimistic
}

const withoutFields = <A>(
  record: Readonly<Record<string, A>>,
  fields: ReadonlySet<string>,
): Readonly<Record<string, A>> =>
  Object.fromEntries(Object.entries(record).filter(([field]) => !fields.has(field)))

/** A failed request's layer and overlays are dropped; the base was never mutated. */
export const settleFailure = (optimistic: OptimisticState, requestId: string): OptimisticState =>
  release(optimistic, requestId)

/**
 * Visible edges for one connection: applicable overlays are placed outside the
 * server-known segments and de-duplicated by edge identity (across overlays too),
 * so a pending insert never corrupts server-known ordering; a `remove` overlay
 * hides its edges wherever they are, and so does `gone` (`goneIn`) of the
 * edge's target. A later prepend lands before an earlier one, a later append
 * after, so pending inserts read in the order they were made. Boundaries still
 * come from the connection's segments.
 */
export const visibleItems = (
  connection: Connection,
  connectionId: string,
  overlays: ReadonlyArray<ConnectionOverlay>,
  gone: (key: EntityKey) => boolean = () => false,
): ReadonlyArray<Edge> => {
  const applicable = overlays.filter(overlay => overlay.connection === connectionId)
  // Overlays are ordered evidence: the last word on an edge wins, so a remove
  // hides it only until a later insert brings it back.
  const hidden = new Set<string>()
  for (const overlay of applicable) {
    for (const edge of overlay.edges) {
      if (overlay.position === 'remove') hidden.add(edge.key)
      else hidden.delete(edge.key)
    }
  }
  const noGone = (gone as { readonly none?: boolean }).none === true
  const hides = (edge: Edge): boolean =>
    (hidden.size > 0 && hidden.has(edge.key)) ||
    (!noGone && gone(entityKey(edge.ref.entity, edge.ref.id)))
  const raw = items(connection)
  const unchanged = hidden.size === 0 && noGone
  const known = unchanged ? raw : raw.filter(edge => !hides(edge))
  const hasInserts = applicable.some(overlay => overlay.position !== 'remove')
  if (!hasInserts) return known

  const baseSeen = unchanged ? connectionKeysOf(connection) : new Set(known.map(edge => edge.key))
  const addedSeen = new Set<string>()
  const isSeen = (key: string): boolean => baseSeen.has(key) || addedSeen.has(key)

  const take = (position: 'prepend' | 'append'): ReadonlyArray<Edge> => {
    const edges: Edge[] = []
    const ordered = applicable.filter(value => value.position === position)
    for (const overlay of position === 'prepend' ? [...ordered].reverse() : ordered) {
      for (const edge of overlay.edges) {
        if (isSeen(edge.key) || hides(edge)) continue
        addedSeen.add(edge.key)
        edges.push(edge)
      }
    }
    return edges
  }

  const before = take('prepend')
  const after = take('append')
  if (before.length === 0 && after.length === 0) return known
  return [...before, ...known, ...after]
}
