/** Where SQL lowering and rendering refusals occurred in the author's definition. */
import { Option } from 'effect'
import * as Node from './node.js'
import { LowerUnsupportedError, type UnsupportedPart } from './passes/error.js'
import type { Sql, SqlPiece } from './sqlPieces.js'

/** Primitive emitters only see operands or SQL pieces. The enclosing term fills a missing site. */
export const atNode = (
  error: LowerUnsupportedError,
  node: Node.Node,
  written: Node.Node = node,
): LowerUnsupportedError => {
  const locate = (part: UnsupportedPart): UnsupportedPart => {
    if (Option.isNone(part.node)) return { ...part, node: Option.some(node) }
    if (node === written) return part
    const source = originalNode(node, written, part.node.value)
    return source === part.node.value ? part : { ...part, node: Option.some(source) }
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

// Only on failure. A front may keep a child, rebuild its ancestors, or replace
// a whole subtree. In the last case the original enclosing term owns the refusal.
const originalNode = (original: Node.Node, written: Node.Node, refused: Node.Node): Node.Node => {
  const seen = new Set<Node.Node>()
  const contains = (term: Node.Node): boolean => {
    if (term === refused) return true
    if (seen.has(term)) return false
    seen.add(term)
    return children(term).some(contains)
  }
  if (contains(original)) return refused
  seen.clear()
  const find = (before: Node.Node, after: Node.Node): Option.Option<Node.Node> => {
    if (after === refused) return Option.some(before)
    if (seen.has(after)) return Option.none()
    seen.add(after)
    const parts = children(after)
    const prior = children(before)
    if (
      before._tag !== after._tag ||
      prior.length !== parts.length ||
      (Node.$is('Call')(before) && Node.$is('Call')(after) && before.op !== after.op)
    ) {
      return parts.some(contains) ? Option.some(before) : Option.none()
    }
    for (const [i, part] of parts.entries()) {
      const found = find(prior[i]!, part)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  return Option.getOrElse(find(original, written), () => original)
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
  for (const piece of sql) {
    if (piece._tag === 'Text') continue
    const site = sites.get(piece)
    if (site === undefined) sites.set(piece, { node })
    else if (node !== written) sites.set(piece, { node: site.node, original: node, written })
  }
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
