/**
 * Where one row falls in a loaded list, by the list's own declared order:
 * the decidable half of placing a row instead of fetching the list again.
 *
 * A list is segments of edges between boundaries, and only a `Terminal`
 * boundary says nothing lies beyond it. So a row is placed between two loaded
 * edges, or before a segment's first edge when that segment starts the list,
 * or at its end when it ends it; a row that sorts past a `Cursor` or into a
 * gap belongs to rows the client has not read, and is `Outside`. Anything the
 * client cannot judge exactly (a body it cannot place, a field a row lacks,
 * keys it cannot compare) is `Unknown`, with why, never a guess.
 *
 * Pure: it reads the store and the list it is given.
 */
import { Data, Match, Option, Schema, SchemaAST } from 'effect'
import {
  Query as Relational,
  SchemaShape,
  compareRows,
  dependenciesOf,
  type AnyQuery,
  type MemoryOperators,
} from 'foldkit-entity'
import type { Connection, Edge } from './connection.js'
import { entityKey, readField, type EntityStore } from './store.js'
import { entityKeyPrefix } from './storeKey.js'

/** Where a row falls in a loaded list. */
export type RowPlace = Data.TaggedEnum<{
  /** Just before this edge, in this segment. */
  Before: { readonly segment: number; readonly edge: string }
  /** After every edge of this segment, which ends the list. */
  End: { readonly segment: number }
  /** In rows the list has not loaded: past a `Cursor` boundary, or in a gap. */
  Outside: {}
  /** Not judged exactly, and why. */
  Unknown: { readonly reason: string }
}>
export const RowPlace = Data.taggedEnum<RowPlace>()

/**
 * The values a row holds of the fields an order reads, a call's arguments
 * included, or none when it lacks one. An `id` no Selection stored is its key's, when the id is stored as
 * text as a key holds it, so the id tie-break every order ends on does not
 * make such a row unplaceable; a number id is never compared as text.
 */
const keysOf = (
  store: EntityStore,
  key: string,
  id: Option.Option<string>,
  idIsText: boolean,
  fields: ReadonlyArray<{ readonly key: string }>,
): Option.Option<Readonly<Record<string, unknown>>> => {
  const values: Record<string, unknown> = Object.create(null)
  for (const { key: field } of fields) {
    const stored = readField(store, key, field)
    const value = field === 'id' && Option.isNone(stored) && idIsText ? id : stored
    if (Option.isNone(value)) return Option.none()
    values[field] = value.value
  }
  return Option.some(values)
}

/**
 * Whether a field may hold less here than on the server: a time read as a
 * `Date` keeps milliseconds of a column that keeps microseconds, and a number
 * the first digits of a `numeric`. An integer, a truth and text as it is stored
 * are what the row holds.
 */
const mayBeRounded = (schema: Schema.Top): boolean => {
  const stored = Schema.toEncoded(schema).ast
  return (
    schema.ast.encoding !== undefined ||
    SchemaShape.present(stored).some(
      each => SchemaAST.isNumber(each) && !SchemaShape.holdsIntegers(each),
    )
  )
}

/**
 * Where the row stored under `key` falls in `connection`, by `body`'s order
 * for `input` (encoded, as a connection's identity carries it), a call in it
 * run by `operators`. The row's own edge, if the list holds it, is left out:
 * placing a row that moved asks where it goes now.
 */
export const placeIn = (
  store: EntityStore,
  connection: Connection,
  body: AnyQuery,
  input: Readonly<Record<string, unknown>>,
  key: string,
  operators: MemoryOperators,
): RowPlace => {
  const placement = Relational.placement(body, input, { operators })
  if (placement._tag === 'NotPlaceable') return RowPlace.Unknown({ reason: placement.reason })
  const terms = Relational.orderFor(body, input)
  const fields = dependenciesOf(...terms).fields
  // The row is of the body's Entity, so its key is that name, a colon, its id.
  const prefix = entityKeyPrefix(body.entity.name)
  const id = key.startsWith(prefix) ? Option.some(key.slice(prefix.length)) : Option.none()
  const members = body.entity.fields as Readonly<Record<string, { readonly schema: Schema.Top }>>
  const idField = members.id
  const idIsText = idField !== undefined && SchemaAST.isString(Schema.toEncoded(idField.schema).ast)
  const row = keysOf(store, key, id, idIsText, fields)
  if (Option.isNone(row)) {
    return RowPlace.Unknown({ reason: `${key} lacks a field the order reads` })
  }
  /** Negative when the row sorts before the edge by `by`; none when the edge cannot be compared. */
  const against = (edge: Edge, by = terms): Option.Option<number> =>
    Option.flatMap(
      keysOf(
        store,
        entityKey(edge.ref.entity, edge.ref.id),
        Option.some(edge.ref.id),
        idIsText,
        fields,
      ),
      values => {
        try {
          return Option.some(
            compareRows(by, row.value, values, body.entity.name, { input, operators }),
          )
        } catch {
          return Option.none()
        }
      },
    )

  // A row that was a segment's first or last edge beside a `Cursor` was
  // itself where its page began or ended: its old keys are gone from the
  // store, so whether it moved past that boundary cannot be told.
  const boundary = RowPlace.Unknown({ reason: `${key} was where its page met rows not loaded` })
  // Two rows the server tells apart may read alike here, and the id then says
  // which side of a boundary the row is on, where the server may say the other:
  // held back as one not loaded, it would be in no page that is ever asked for.
  const tied = RowPlace.Unknown({
    reason: `${key} reads the same as the row where its page met rows not loaded`,
  })
  // The order as declared, without the id that breaks its ties.
  const declared = terms.filter(term => dependenciesOf(term).fields.some(({ key }) => key !== 'id'))
  const rounded = fields.some(({ key: field }) =>
    Option.exists(Option.fromUndefinedOr(members[field]), ({ schema }) => mayBeRounded(schema)),
  )
  const beyond = (edge: Edge | undefined): RowPlace | undefined =>
    rounded && edge !== undefined && Option.contains(against(edge, declared), 0) ? tied : undefined
  const { segments } = connection
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!
    const { edges } = segment
    const n = edges.length
    let lo = 0
    let hi = n
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const edge = edges[mid]!
      if (edge.key === key) {
        if (mid > lo) {
          const prev = edges[mid - 1]!
          const sign = against(prev)
          if (Option.isNone(sign)) {
            return RowPlace.Unknown({ reason: `${prev.key} lacks a field the order reads` })
          }
          if (sign.value < 0) hi = mid - 1
          else lo = mid + 1
        } else {
          lo = mid + 1
        }
        continue
      }
      const sign = against(edge)
      if (Option.isNone(sign)) {
        return RowPlace.Unknown({ reason: `${edge.key} lacks a field the order reads` })
      }
      if (sign.value < 0) {
        hi = mid
      } else {
        lo = mid + 1
      }
    }
    if (lo < n && edges[lo]!.key === key) lo += 1
    if (lo < n) {
      const before = RowPlace.Before({ segment: index, edge: edges[lo]!.key })
      const hasBefore = lo > 0 && !(lo === 1 && edges[0]!.key === key)
      if (hasBefore) return before
      // Before this segment's first edge is loaded only when nothing precedes it.
      return Match.value(segment.start).pipe(
        Match.tag('Terminal', () => before),
        Match.orElse(() =>
          edges[0]!.key === key ? boundary : (beyond(edges[0]) ?? RowPlace.Outside()),
        ),
      )
    }
    // After every edge of this segment: its end, if nothing follows; else the
    // next segment, or rows not loaded.
    const ends = Match.value(segment.end).pipe(
      Match.tag('Terminal', () => true),
      Match.orElse(() => false),
    )
    if (ends) return RowPlace.End({ segment: index })
    if (n > 0 && edges[n - 1]!.key === key) return boundary
    const unsettled = beyond(edges[n - 1])
    if (unsettled !== undefined) return unsettled
  }
  return RowPlace.Outside()
}

/** The connection without the edge of `key`, or the connection itself when it holds none. */
export const withoutEdge = (connection: Connection, key: string): Connection =>
  connection.segments.some(segment => segment.edges.some(edge => edge.key === key))
    ? {
        ...connection,
        segments: connection.segments.map(segment => ({
          ...segment,
          edges: segment.edges.filter(edge => edge.key !== key),
        })),
      }
    : connection

export interface SingleEdgeInsert {
  readonly base: ReadonlyArray<Edge>
  readonly at: number
  readonly added: Edge
}

const singleInserts = new WeakMap<ReadonlyArray<Edge>, SingleEdgeInsert>()

/** If `edges` was built by inserting one edge into `base` at `at`, return that metadata. */
export const singleInsertOf = (edges: ReadonlyArray<Edge>): SingleEdgeInsert | undefined =>
  singleInserts.get(edges)

/** The connection with `edge` where `place` says: before an edge, or at a segment's end. */
export const withEdge = (
  connection: Connection,
  added: Edge,
  place: Extract<RowPlace, { readonly _tag: 'Before' | 'End' }>,
): Connection => ({
  ...connection,
  segments: connection.segments.map((segment, index) => {
    if (index !== place.segment) return segment
    const at = Match.value(place).pipe(
      Match.tagsExhaustive({
        Before: ({ edge }) => segment.edges.findIndex(held => held.key === edge),
        End: () => segment.edges.length,
      }),
    )
    const nextEdges = [...segment.edges.slice(0, at), added, ...segment.edges.slice(at)]
    if (connection.segments.length === 1 && at >= 0) {
      singleInserts.set(nextEdges, { base: segment.edges, at, added })
    }
    return { ...segment, edges: nextEdges }
  }),
})
