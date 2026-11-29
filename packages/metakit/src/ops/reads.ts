/**
 * What an expression reads (`readsOfNode`), from its nodes alone: a walker
 * that needs no partial evaluation, so a page that reads a transition's
 * footprint carries none.
 */
import { Option } from 'effect'
import * as Node from '../node.js'

/** A place a term reads: of the environment, or, where `bound` is set, of the element that binder holds. */
export type Read = Pick<Node.PathNode, 'segments' | 'bound'>

/**
 * Every place `node` reads, the reads of an element whose binder is outside
 * `node` among them: `Option.none()` means unbounded (an opaque term with no
 * declared reads).
 *
 * A `Rows` body's read of its element is a read of every element: under a
 * list at `todos`, a read of the element's `title` reads `todos.*.title`,
 * and under related rows `<relation>.*.title` below the row they point at. A
 * body that reads nothing of its element still reads which elements there
 * are: the list itself.
 */
export const readsOfTerm = (node: Node.Node): Option.Option<ReadonlyArray<Read>> => {
  const seen = new Map<string, Read>()
  let unbounded = false
  const add = (read: Read): void => {
    const k = Node.key(Node.Path({ ...read, ast: Option.none() }))
    if (!seen.has(k)) seen.set(k, read)
  }

  const visit = (current: Node.Node, read: (read: Read) => void): void => {
    if (unbounded) return
    Node.$match(current, {
      Lit: () => {},
      Path: ({ segments, bound }) => read(bound === undefined ? { segments } : { segments, bound }),
      Call: ({ args }) => {
        for (const arg of args) visit(arg, read)
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond, read)
        visit(then, read)
        visit(otherwise, read)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on, read)
        for (const [, branch] of cases) visit(branch, read)
        if (Option.isSome(otherwise)) visit(otherwise.value, read)
      },
      Opaque: ({ reads }) => {
        if (Option.isNone(reads)) {
          unbounded = true
          return
        }
        for (const segments of reads.value) read({ segments })
      },
      Rows: rows => {
        const source: Array<Read> = []
        visit(Node.rowsSource(rows.over), each => source.push(each))
        const body: Array<Read> = []
        for (const part of Node.rowsBody(rows)) visit(part, each => body.push(each))
        for (const each of readsOfRows(rows, source, body)) read(each)
      },
    })
  }

  visit(node, add)
  return unbounded ? Option.none() : Option.some(Array.from(seen.values()))
}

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

/**
 * What `rows` reads, from what its source and its body read: a body's read
 * of its element is a read of every element, under each place the elements
 * are (the list's own reads, or the slot under the row they point at); a
 * body that reads nothing of its element still reads those places.
 */
export const readsOfRows = (
  rows: Pick<Node.Rows, 'over' | 'binder'>,
  source: ReadonlyArray<Read>,
  body: ReadonlyArray<Read>,
): ReadonlyArray<Read> => {
  const bases = source.map(read =>
    Node.RowsOver.$match(rows.over, {
      List: () => read,
      Related: ({ relation }) => ({
        ...read,
        segments: [...read.segments, Node.relatedSegment(relation)],
      }),
    }),
  )
  const isOwn = (read: Read): boolean => read.bound === rows.binder
  return [
    ...body.flatMap(read =>
      isOwn(read)
        ? bases.map(base => ({ ...base, segments: [...base.segments, '*', ...read.segments] }))
        : [read],
    ),
    ...(body.some(isOwn) ? [] : bases),
  ]
}
