/** Rewriting the reads of a node's environment: `prefix`, `mapPaths`, `substitutePaths`. */
import { madeBy, noteMade } from './madeBy.js'
import type { Join } from './pathJoin.js'
import { sameRead, type ReadPlan } from './readPlan.js'
import { Option } from 'effect'
import { isRefusal } from './nodeOps.js'
import { readHeldPath } from './nodeText.js'
import { isPlainObject } from './platform.js'
import {
  Opaque,
  Path,
  $match,
  formsAlong,
  type HeldRead,
  type Node,
  type PathNode,
} from './nodeTree.js'
import { labelled, mapNodes } from './nodeWalks.js'
import { keepOuter, placedForms, SLICE_FORMS } from './readFormsJoin.js'

/**
 * The printer's view of a node, handed to a `Note` by `Expr.show`: the
 * subterms it prints, and the node's text with its `k`th subterm as `part(k)`.
 */
export interface NodePrinter {
  readonly parts: (node: Node) => ReadonlyArray<Node>
  readonly showWith: (node: Node, part: (k: number) => string) => string
  /** The text of `read`, its `j`th segment printed as the index `segment(j)` gives, where it gives one. */
  readonly showRead: (read: PathNode, segment?: (j: number) => string | undefined) => string
}

/**
 * Documentation kept beside a term (the iteration a `For` expanded), outside
 * `Node.key`, every hash and the codec. Its owner writes it to `notes`; the
 * note says how it moves through a rewrite of reads and how it prints, so
 * neither this module nor the printer holds its code, and a page that writes
 * no note ships none.
 */
export interface Note {
  /** The note for the node `rewrite` made of the one this note is on. */
  readonly moved: (rewrite: (node: Node) => Node) => Note
  /** The text of `node`, which this note is on. */
  readonly show: (node: Node, printer: NodePrinter) => string
}

export const notes = new WeakMap<Node, Note>() // state: each noted node's documentation, weakly held; never part of Node.key, a hash or the codec

export const foldScopes = new WeakMap<Node, unknown>() // state: each scoped Rows node's fold scope, weakly held; never part of Node.key, a hash or the codec

/**
 * One rewrite of a term's reads: `free` gives the node for each read of the
 * environment and `opaque` the node for each opaque term; a bound read names
 * its binder, not a scope, so it is left as it is. The function
 * returned visits a node object once across all its calls and gives one node
 * for it, so a subterm shared in its input is shared in its output, and a
 * noted node's note moves to the node it gives (`notes`).
 * Its memo is its own: two rewrites never share one.
 */
export const rewriteReads = (
  free: (path: PathNode) => PathNode,
  opaque: (node: Opaque) => Node,
): ((node: Node) => Node) => rewriteTerms(free, opaque)

/**
 * As `rewriteReads`, where a read may give way to a term that is no read. What the term
 * gives has to be what the read gives, so `replaceReads` (`replaceReads.ts`) alone calls it.
 */
export const rewriteTerms = (
  free: (path: PathNode) => Node,
  opaque: (node: Opaque) => Node,
): ((node: Node) => Node) => {
  const memo = new WeakMap<Node, Node>()
  const throughParts = (node: Node): Node => mapNodes(node, visit)
  const visit = (current: Node): Node => {
    const known = memo.get(current)
    if (known !== undefined) return known
    const rewritten = $match(current, {
      Lit: throughParts,
      Path: path => (path.bound === undefined ? free(path) : path),
      Opaque: opaque,
      Call: throughParts,
      If: throughParts,
      Match: throughParts,
      Rows: throughParts,
    })
    const moved = labelled(rewritten, current.label)
    memo.set(current, moved)
    const note = notes.get(current)
    if (note !== undefined && !notes.has(moved)) notes.set(moved, note.moved(visit))
    const scope = foldScopes.get(current)
    if (scope !== undefined && !foldScopes.has(moved)) foldScopes.set(moved, scope)
    // `mapNodes` hands this on; `free` and `opaque` give a node of their own.
    const maker = madeBy(current)
    if (maker !== undefined && madeBy(moved) === undefined) noteMade(moved, maker)
    return moved
  }
  return visit
}

/**
 * Prefix every read of the environment (and `Opaque` read/env) inside `node` with `segments`.
 * `outer` is how a read takes each position `segments` reach, the environment first and the
 * place `node`'s environment is read at last (`formsAlong` of a path to it); where it says
 * storage no Schema describes the place, which is then read as `node`'s own paths read their
 * environment (`placedForms`). A term over one slice goes through `inSlice`. A subterm
 * `node` shares is shared in the result, and a term the prefix changes nothing in is the
 * term itself, so a refusal still names the node its author holds.
 */
export const prefix = (
  node: Node,
  segments: ReadonlyArray<string>,
  outer: ReadonlyArray<HeldRead>,
): Node => rewritePrefix(node, segments, outer)

/** Where a term is put: the path to it, the Schema it is declared by, and their join, handed in so this module holds no Schema walk. */
interface Place extends Join {
  readonly node: PathNode
  readonly ast: PathNode['ast']
}

/** Lift free reads to the place itself, including the row that binds it. */
export const prefixAt = (node: Node, place: Place): Node =>
  rewritePrefix(node, place.node.segments, formsAlong(place.node), place)

export const placedRead = (
  outer: ReadonlyArray<HeldRead>,
  path: Pick<PathNode, 'forms'>,
  replaced = 0,
): { readonly forms: ReadPlan } => placedForms(outer, path.forms, replaced)

const rewritePrefix = (
  node: Node,
  segments: ReadonlyArray<string>,
  outer: ReadonlyArray<HeldRead>,
  place?: Place,
): Node => {
  const bound = place?.node.bound
  return rewriteReads(
    path => {
      const forms = placedRead(outer, path)
      if (place !== undefined && keepOuter(place, path))
        return place.standsFor(path) || sameRead(place.node.forms, forms.forms)
          ? place.node
          : Path({
              ...place.node,
              ast: place.resultOf(forms.forms, place.ast),
              root: place.anchor,
              ...forms,
            })
      if (
        bound === undefined &&
        segments.length === 0 &&
        (path.root !== undefined || place?.anchor === undefined) &&
        sameRead(forms.forms, path.forms)
      )
        return path
      const joined = [...segments, ...path.segments]
      place?.within(joined)
      if (bound !== undefined) return Path({ segments: joined, ast: path.ast, bound, ...forms })
      return Path({
        segments: joined,
        ast: path.ast,
        ...forms,
        root:
          path.root === undefined
            ? place?.anchor
            : { at: [...segments, ...path.root.at], ast: path.root.ast },
      })
    },
    ({ name, gives, reads, run }) => {
      // An opaque read list has no binder. It cannot describe reads of an element.
      if (bound !== undefined)
        throw new Error(`[metakit] Expr.lift: cannot bind opaque term "${name}" to an element`)
      return Opaque({
        name,
        gives,
        reads: Option.map(reads, list => list.map(s => [...segments, ...s])),
        run: (env, foreign, evaluate) => {
          const sub = readHeldPath(env, segments)
          return sub === null || isRefusal(sub) ? sub : run(keepSlots(env, sub), foreign, evaluate)
        },
      })
    },
  )(node)
}

/**
 * Where a Schema's value stands in an environment: it is the environment, or one named
 * slice of it (`state`, `input`). Nothing deeper: what lies on the way to a deeper place
 * has a Schema, whose forms `prefix` asks for.
 */
export type SliceAt = readonly [] | readonly [slice: string]

/** `node`, a term over the value at `at`, as a term over the environment that holds it there. */
export const inSlice = (node: Node, at: SliceAt): Node =>
  at.length === 0 ? node : prefix(node, at, SLICE_FORMS)

/** `sub` holding the elements `env` holds under binders' slots, which a prefix must not drop. */
const keepSlots = (env: unknown, sub: unknown): unknown => {
  if (env === null || typeof env !== 'object') return sub
  const slots = Object.getOwnPropertySymbols(env)
  if (slots.length === 0 || sub === null || typeof sub !== 'object' || !isPlainObject(sub))
    return sub
  const kept: Record<PropertyKey, unknown> = { ...sub }
  for (const slot of slots) kept[slot] = (env as Record<symbol, unknown>)[slot]
  return kept
}

/**
 * Every read of the environment in `node` moved to the read `path` gives; a bound read is left as it is.
 * A term that is no read takes a read's place through `replaceReads` alone.
 * `path` is asked once per `Path` node object, and a subterm `node` shares is shared in the result.
 */
export const mapPaths = (node: Node, path: (node: PathNode) => PathNode): Node =>
  rewriteReads(path, o => o)(node)
