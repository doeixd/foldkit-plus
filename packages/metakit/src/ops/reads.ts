/**
 * What an expression reads (`readsOfNode`), from its nodes alone: a walker
 * that needs no partial evaluation, so a page that reads a transition's
 * footprint carries none.
 */
import { Option } from 'effect'
import { keyFieldsOfAst } from '../keyFields.js'
import * as Node from '../node.js'

/** A place a term reads: of the environment, or, where `bound` is set, of the element that binder holds. */
export type Read = Pick<Node.PathNode, 'segments' | 'bound'>

/** A place a list, or a row related rows hang from, is read from, with the fields its Schema keys it by. */
interface ListRead extends Read {
  readonly keyFields: Option.Option<ReadonlyArray<string>>
}

/**
 * What a term reads, for each reader of it: `all` where its value is read whole, and where a fold
 * reads its rows, the places those are (`rows`) beside what else it reads to give them (`beside`).
 * Built of the readings of a term's parts by the functions below alone, so a term and what the
 * judge has left of one (`leftover.ts`) read by one rule.
 */
export interface Reading {
  readonly all: ReadonlyArray<Read>
  readonly rows: ReadonlyArray<ListRead>
  readonly beside: ReadonlyArray<Read>
}

/** A term whose rows, if it gives any, are at no place of the environment. */
const placeless = (all: ReadonlyArray<Read>): Reading => ({ all, rows: [], beside: all })

/** What a literal reads. */
export const readsNothing: Reading = placeless([])

export const readingOfPath = ({ segments, bound, ast }: Node.PathNode): Reading => {
  const read = bound === undefined ? { segments } : { segments, bound }
  return {
    all: [read],
    rows: [{ ...read, keyFields: Option.flatMap(ast, keyFieldsOfAst) }],
    beside: [],
  }
}

/** What an opaque term declares it reads: none where it declares nothing, since it may read everything. */
export const readingOfOpaque = ({ reads }: Node.Opaque): Option.Option<Reading> =>
  Option.map(reads, list => placeless(list.map(segments => ({ segments }))))

export const readingOfCall = (op: Node.AnyOp, args: ReadonlyArray<Reading>): Reading => {
  const all = args.flatMap(arg => arg.all)
  // A call can inspect any part of its inputs before it produces a list; `null.coalesce` hands one on.
  return !Node.isForeign(op) && op.id === 'null.coalesce'
    ? { all, rows: args.flatMap(arg => arg.rows), beside: args.flatMap(arg => arg.beside) }
    : placeless(all)
}

/** What a choice (`If`, `Match`) reads: what it turns on, and each of its arms. */
export const readingOfChoice = (on: Reading, arms: ReadonlyArray<Reading>): Reading => ({
  all: [...on.all, ...arms.flatMap(arm => arm.all)],
  rows: arms.flatMap(arm => arm.rows),
  beside: [...on.all, ...arms.flatMap(arm => arm.beside)],
})

/**
 * What `rows` reads, from what its source and its body read: a body's read
 * of its element is a read of every element, under each place the elements
 * are (the list's own reads, or the slot under the row they point at); a
 * body that reads nothing of its element still reads those places.
 */
export const readingOfRows = (
  rows: Pick<Node.Rows, 'fold' | 'over' | 'binder' | 'value' | 'set'>,
  source: Reading,
  bodies: ReadonlyArray<Reading>,
): Reading => {
  const bases = Node.RowsOver.$match(rows.over, {
    List: () => source.rows,
    Related: ({ relation }) =>
      source.rows.map(read => ({
        ...read,
        segments: [...read.segments, Node.relatedSegment(relation.name)],
        keyFields: Option.some<ReadonlyArray<string>>([]),
      })),
  })
  const places = bases.map(({ keyFields: _, ...read }): Read => read)
  const under = (rest: ReadonlyArray<string>): ReadonlyArray<Read> =>
    places.map(place => ({ ...place, segments: [...place.segments, '*', ...rest] }))
  const body = bodies.flatMap(each => each.all)
  const isOwn = (read: Read): boolean => read.bound === rows.binder
  const readsElement = body.some(isOwn)
  const folded = [
    ...source.beside,
    ...body.flatMap(read => (isOwn(read) ? under(read.segments) : [read])),
  ]
  const ofPlaces = readsElement ? [] : places
  const handsRowsOn = rows.fold.id === 'keep' || rows.fold.id === 'patch'
  const givesWholeRows =
    readsElement && (handsRowsOn || (rows.fold.id === 'find' && Option.isNone(rows.value)))
  const all = [...folded, ...(givesWholeRows ? under([]) : []), ...ofPlaces]
  if (!handsRowsOn) return placeless(all)
  // An inner patch over a keyed list that modifies a key field checks key uniqueness across all rows.
  const keysChecked =
    rows.fold.id === 'patch' && Node.RowsOver.$is('List')(rows.over)
      ? bases.flatMap(({ keyFields, ...place }): ReadonlyArray<Read> => {
          const at = (rest: ReadonlyArray<string>): Read => ({
            ...place,
            segments: [...place.segments, '*', ...rest],
          })
          if (Option.isNone(keyFields)) return rows.set.length > 0 ? [at([])] : []
          return rows.set.some(([field]) => keyFields.value.includes(field))
            ? keyFields.value.map(field => at([field]))
            : []
        })
      : []
  return { all, rows: bases, beside: [...folded, ...ofPlaces, ...keysChecked] }
}

/** What `node` reads, by the readings of its parts: none where an opaque term declares nothing. */
export const readingOf = (node: Node.Node): Option.Option<Reading> =>
  Node.$match(node, {
    Lit: () => Option.some(readsNothing),
    Path: path => Option.some(readingOfPath(path)),
    Opaque: readingOfOpaque,
    Call: ({ op, args }) =>
      Option.map(Option.all(args.map(readingOf)), reads => readingOfCall(op, reads)),
    If: ({ cond, then, otherwise }) => choice(cond, [then, otherwise]),
    Match: ({ on, cases, otherwise }) =>
      choice(on, [...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]),
    Rows: rows =>
      Option.map(
        Option.all([
          readingOf(Node.rowsSource(rows.over)),
          Option.all(Node.rowsBody(rows).map(readingOf)),
        ]),
        ([source, bodies]) => readingOfRows(rows, source, bodies),
      ),
  })

const choice = (on: Node.Node, arms: ReadonlyArray<Node.Node>): Option.Option<Reading> =>
  Option.map(Option.all([readingOf(on), Option.all(arms.map(readingOf))]), ([from, reads]) =>
    readingOfChoice(from, reads),
  )

/**
 * Every place `node` reads, once, the reads of an element whose binder is outside
 * `node` among them: `Option.none()` means unbounded (an opaque term with no
 * declared reads).
 *
 * A `Rows` body's read of its element is a read of every element: under a
 * list at `todos`, a read of the element's `title` reads `todos.*.title`,
 * and under related rows `<relation>.*.title` below the row they point at. A
 * body that reads nothing of its element still reads which elements there
 * are: the list itself.
 */
export const readsOfTerm = (node: Node.Node): Option.Option<ReadonlyArray<Read>> =>
  Option.map(readingOf(node), ({ all }) => {
    const seen = new Map<string, Read>()
    for (const read of all) {
      const key = Node.key(Node.Path({ ...read, ast: Option.none() }))
      if (!seen.has(key)) seen.set(key, read)
    }
    return [...seen.values()]
  })

/**
 * Collect the static read footprint of `node` in the environment:
 * `Option.none()` means unbounded (an opaque term with no declared reads). A
 * read of an element whose fold is outside `node` is not a read of the
 * environment and is not among them (`readsOfTerm` keeps it).
 */
export const readsOfNode = (node: Node.Node): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(readsOfTerm(node), reads =>
    reads.flatMap(({ segments, bound }) => (bound === undefined ? [segments] : [])),
  )
