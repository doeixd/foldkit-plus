/** Rewriting the reads of a node's environment: `prefix`, `mapPaths`, `substitutePaths`. */
import { Option } from 'effect'
import { isRefusal } from './nodeOps.js'
import { readHeldPath } from './nodeText.js'
import { isPlainObject } from './plain.js'
import {
  Call,
  formsJoined,
  If,
  Match,
  Opaque,
  Path,
  $match,
  mapRows,
  type HeldRead,
  type Node,
  type PathNode,
} from './nodeTree.js'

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
  free: (path: PathNode) => Node,
  opaque: (node: Opaque) => Node,
): ((node: Node) => Node) => {
  const memo = new WeakMap<Node, Node>()
  const visit = (current: Node): Node => {
    const known = memo.get(current)
    if (known !== undefined) return known
    const rewritten = $match(current, {
      Lit: lit => lit,
      Path: path => (path.bound === undefined ? free(path) : path),
      Call: call => {
        const args = call.args.map(visit)
        return args.every((arg, i) => arg === call.args[i]) ? call : Call({ op: call.op, args })
      },
      If: node => {
        const [cond, then, otherwise] = [visit(node.cond), visit(node.then), visit(node.otherwise)]
        return cond === node.cond && then === node.then && otherwise === node.otherwise
          ? node
          : If({ cond, then, otherwise })
      },
      Match: ({ on, cases, otherwise }) =>
        Match({
          on: visit(on),
          cases: cases.map(([v, b]) => [v, visit(b)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Opaque: opaque,
      Rows: rows => mapRows(rows, visit, visit),
    })
    const moved =
      current.label === undefined || rewritten.label === current.label
        ? rewritten
        : Object.freeze(
            Object.assign(Object.create(Object.getPrototypeOf(rewritten)) as Node, rewritten, {
              label: current.label,
            }),
          )
    memo.set(current, moved)
    const note = notes.get(current)
    if (note !== undefined && !notes.has(moved)) notes.set(moved, note.moved(visit))
    const scope = foldScopes.get(current)
    if (scope !== undefined && !foldScopes.has(moved)) foldScopes.set(moved, scope)
    return moved
  }
  return visit
}

const allStorage = (count: number): ReadonlyArray<HeldRead> =>
  Array.from({ length: count }, (): HeldRead => 'storage')

/** The forms of `path` read from the place `outer` (`inserted + 1` long) reaches; none where every position is storage. */
const formsPrefixed = (
  path: PathNode,
  inserted: number,
  outer: ReadonlyArray<HeldRead> | undefined,
): { readonly forms?: ReadonlyArray<HeldRead> } => {
  const forms = formsJoined(
    outer ?? allStorage(inserted + 1),
    path.forms ?? allStorage(path.segments.length + 1),
  )
  return forms.every(form => form === 'storage') ? {} : { forms }
}

const sameForms = (
  a: ReadonlyArray<HeldRead> | undefined,
  b: ReadonlyArray<HeldRead> | undefined,
): boolean =>
  a === b ||
  ((a ?? []).length === (b ?? []).length && (a ?? []).every((form, i) => form === (b ?? [])[i]))

/**
 * Prefix every read of the environment (and `Opaque` read/env) inside `node` with `segments`.
 * `outer` is how a read takes each position `segments` reach, the environment first and the
 * place `node`'s environment is read at last (a path to it carries them); where it is not
 * given they carry no Schema, so the place is read as `node`'s own paths read their
 * environment (`formsJoined`). A subterm `node` shares is shared in the result, and a
 * term the prefix changes nothing in is the term itself, so a refusal still names the node
 * its author holds.
 */
export const prefix = (
  node: Node,
  segments: ReadonlyArray<string>,
  outer?: ReadonlyArray<HeldRead>,
): Node =>
  segments.length === 0 && outer === undefined
    ? node
    : rewriteReads(
        path => {
          const forms = formsPrefixed(path, segments.length, outer)
          if (segments.length === 0 && sameForms(forms.forms, path.forms)) return path
          return Path({
            segments: [...segments, ...path.segments],
            ast: path.ast,
            ...(path.set === undefined ? {} : { set: path.set }),
            ...forms,
            ...(path.root === undefined
              ? {}
              : { root: { at: [...segments, ...path.root.at], ast: path.root.ast } }),
          })
        },
        ({ name, gives, reads, run }) =>
          Opaque({
            name,
            gives,
            reads: Option.map(reads, list => list.map(s => [...segments, ...s])),
            run: (env, foreign, evaluate) => {
              const sub = readHeldPath(env, segments)
              return sub === null || isRefusal(sub)
                ? sub
                : run(keepSlots(env, sub), foreign, evaluate)
            },
          }),
      )(node)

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
 * Every read of the environment in `node` passed through `path`; a bound read is left as it is.
 * `path` is asked once per `Path` node object, and a subterm `node` shares is shared in the result.
 */
export const mapPaths = (node: Node, path: (node: PathNode) => Node): Node =>
  rewriteReads(path, o => o)(node)

/** Substitute matching `Path` nodes using `replace`, asked once per `Path` node object; sharing is kept. */
export const substitutePaths = (
  node: Node,
  replace: (segments: ReadonlyArray<string>) => Option.Option<Node>,
): Node => mapPaths(node, path => Option.getOrElse(replace(path.segments), () => path))
