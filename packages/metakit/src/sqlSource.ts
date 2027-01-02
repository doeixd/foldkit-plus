/** Where SQL lowering and rendering refusals occurred in the author's definition. */
import { Option } from 'effect'
import * as Node from './node.js'
import { LowerUnsupportedError, type UnsupportedPart } from './passes/error.js'
import { hasOrigin, originOf } from './passes/origin.js'
import type { SqlPiece } from './sqlPieces.js'
import { forEachPiece, type Sql } from './sqlRope.js'

/** Primitive emitters only see operands or SQL pieces. The enclosing term fills a missing site. */
export const atNode = (
  error: LowerUnsupportedError,
  node: Node.Node,
  written: Node.Node = node,
): LowerUnsupportedError => {
  const locate = (part: UnsupportedPart): UnsupportedPart => {
    if (Option.isNone(part.node)) return { ...part, node: Option.some(node) }
    const refused = part.node.value
    const source = authorsNode(node, written, refused)
    return source === refused ? part : { ...part, node: Option.some(source) }
  }
  const [first, ...rest] = error.parts
  const found = locate(first)
  if (first === found && rest.length === 0) return error
  return new LowerUnsupportedError({
    target: error.target,
    pass: error.pass,
    parts: [found, ...rest.map(locate)],
  })
}

export const children = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Call: call => call.args,
    If: branch => [branch.cond, branch.then, branch.otherwise],
    Match: match => [
      match.on,
      ...match.cases.map(([, arm]) => arm),
      ...Option.toArray(match.otherwise),
    ],
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)],
  })

// Only on failure. The node a rewrite recorded `refused` as standing for (`originOf`), or
// `refused` where it is the author's own. A node a rewrite built without recording one is
// owned by the nearest node enclosing it in `written` that has an owner; never a sibling.
const authorsNode = (original: Node.Node, written: Node.Node, refused: Node.Node): Node.Node => {
  const authored = new Set<Node.Node>()
  const collect = (term: Node.Node): void => {
    if (authored.has(term)) return
    authored.add(term)
    children(term).forEach(collect)
  }
  collect(original)
  const owner = (term: Node.Node): Option.Option<Node.Node> =>
    hasOrigin(term)
      ? Option.some(originOf(term))
      : authored.has(term)
        ? Option.some(term)
        : Option.none()
  const seen = new Set<Node.Node>()
  // Where `term` holds `refused`: the owner of the nearest term enclosing it that has one.
  const find = (term: Node.Node): Option.Option<Option.Option<Node.Node>> => {
    if (term === refused) return Option.some(owner(term))
    if (seen.has(term)) return Option.none()
    seen.add(term)
    for (const child of children(term)) {
      const below = find(child)
      if (Option.isSome(below))
        return Option.some(Option.isSome(below.value) ? below.value : owner(term))
    }
    return Option.none()
  }
  // Not in `written`: an inner site already named it.
  return Option.match(find(written), {
    onNone: () => originOf(refused),
    onSome: owned => Option.getOrElse(owned, () => original),
  })
}

// A renderer can be the first to refuse a column, related fold or custom call.
// Keep its source off the public, serializable SQL pieces.
interface Site {
  readonly node: Node.Node
  readonly original?: Node.Node
  readonly written?: Node.Node
}
const sites = new WeakMap<SqlPiece, Site>() // state: a piece's source for either renderer

export const sourced = (sql: Sql, node: Node.Node, written: Node.Node = node): Sql => {
  forEachPiece(sql, piece => {
    if (piece._tag === 'Text') return
    const site = sites.get(piece)
    if (site === undefined) sites.set(piece, { node })
    else if (node !== written) sites.set(piece, { node: site.node, original: node, written })
  })
  return sql
}

export const copySite = (from: SqlPiece, to: SqlPiece): SqlPiece => {
  const site = sites.get(from)
  if (site !== undefined) sites.set(to, site)
  return to
}

export const atPiece = (error: LowerUnsupportedError, piece: SqlPiece): LowerUnsupportedError => {
  const site = sites.get(piece)
  if (site === undefined) return error
  const located = atNode(error, site.node)
  return site.original === undefined ? located : atNode(located, site.original, site.written)
}
