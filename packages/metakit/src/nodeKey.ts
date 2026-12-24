/** Structural keys name places. Term keys also describe how each place is read. */
import { ownerOf, symbolOf, type RelationRef } from './foldMade.js'
import { Option } from 'effect'
import { Absent } from './absent.js'
import { readFieldHold } from './fieldHold.js'
import { isForeign, type AnyOp } from './nodeOps.js'
import { foreignName } from './foreignNames.js'
import { isAuthentic } from './made.js'
import { facts, isPlainObject } from './platform.js'
import {
  $match,
  ownNode,
  RowsOver,
  type Binder,
  type Lit,
  type Node,
  type PathNode,
} from './nodeTree.js'

const identities = /* @__PURE__ */ facts<object, number>() // state: numbers an object for the keys of this copy only, weakly held; a key that names one is a value of one process and is never stored, and two copies number apart and never compare keys
let nextIdentity = 0 // state: the next number of `identities`; nothing a caller writes or names, and a number is read only through a key of the copy that gave it

/** The number this process gives `value`: the same for one object, another for every other. */
const identityOf = (value: object): number => {
  let id = identities.get(value)
  if (id === undefined) {
    nextIdentity += 1
    id = nextIdentity
    identities.set(value, id)
  }
  return id
}

/**
 * A literal's key: by content for JSON-shaped values, by identity for
 * everything else. A row with its related rows (`Relation.withRows`) holds
 * them under a symbol, and is named with them.
 */
const litKey = (value: unknown): string => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string') return 'string:' + JSON.stringify(value)
  if (value === Absent) return 'absent'
  if (typeof value === 'symbol') {
    throw new TypeError('a literal cannot hold a symbol')
  }
  if (typeof value !== 'object' && typeof value !== 'function') return typeof value + ':' + value
  if (Array.isArray(value)) {
    const body = `[${value.map(litKey).join(',')}]`
    const desc = readFieldHold(value)?.descriptor
    return desc === undefined ? body : `${body}#hold:${litKey(desc)}`
  }
  if (isPlainObject(value)) {
    const fields = Object.keys(value)
      .sort()
      .map(k => `${JSON.stringify(k)}:${litKey(value[k])}`)
    const related = Object.getOwnPropertySymbols(value)
      .map(k => `@${symbolOf(k)}:${litKey(Reflect.get(value, k))}`)
      .sort()
    return `{${[...fields, ...related].join(',')}}`
  }
  return `ref#${identityOf(value)}`
}

/** An operator's name in a key: a foreign one's with its version, so two versions are two terms. */
const opKey = (op: AnyOp): string => (isForeign(op) ? foreignName(op) : op.id)

/**
 * Structural identity. Two reads of a place share this key even when their
 * forms differ. Use sameTerm for substitution.
 *
 * A bound read is written as its distance, `^n`, the folds between it and
 * the one that binds it, so two folds that differ only in their binder have
 * one key wherever they sit; a read whose binder is outside `node` is
 * `^#id`, a value of this process, as an opaque node's key is.
 */
export const key = (node: Node): string => rootKey(node, keyWithin)

const pathKeyWithin = ({ segments, bound }: PathNode, scope: ReadonlyArray<Binder>): string => {
  const read = JSON.stringify(segments)
  if (bound === undefined) return `$${read}`
  const index = scope.lastIndexOf(bound)
  return index === -1 ? `^#${identityOf(bound)}${read}` : `^${scope.length - 1 - index}${read}`
}

/** A path keeps only its own arm of the key reader, even when compared to a wrapped path. */
export const pathKey = (node: PathNode): string => rootKey(node, pathKeyWithin)

// Even explicit storage throughout differs from omitted forms. Only the
// latter takes the Schema-free conversion of a whole value at the leaf.
const pathTermWithin = (node: PathNode, scope: ReadonlyArray<Binder>): string =>
  `${pathKeyWithin(node, scope)}@${JSON.stringify(node.forms ?? null)}`

export const pathTermKey = (node: PathNode): string => rootKey(node, pathTermWithin, terms)

const rootKey = <N extends Node>(
  node: N,
  within: (node: N, scope: ReadonlyArray<Binder>) => string,
  cache = keys,
): string => {
  let known = cache.get(node)
  if (known === undefined) {
    known = within(node, [])
    cache.set(node, known)
  }
  return known
}

// A node is never changed once built, so its key is read once: the checkers ask it of the same
// large terms in every round of a propagation.
const keys = /* @__PURE__ */ facts<Node, string>() // state: each node's key, weakly held; a node is immutable, so a stored key is the one a fresh read would give
const terms = /* @__PURE__ */ facts<Node, string>() // state: weak cache of the same immutable nodes with read forms included

/** The key of the rows `relation` reaches from the value `of` names. By identity, as an `Opaque` node's function is: two relations of one name are two terms. */
export const relatedKey = (of: string, relation: RelationRef): string =>
  `${of}"rel#${identityOf(relation)}"`

const within = (node: Node, scope: ReadonlyArray<Binder>, read: typeof pathKeyWithin): string => {
  const at = (current: Node): string => within(current, scope, read)
  return $match(ownNode(node), {
    Lit: literalWithin,
    Path: path => read(path, scope),
    Call: ({ op, args }) => `${opKey(op)}(${args.map(at).join(',')})`,
    If: ({ cond, then, otherwise }) => `if(${at(cond)},${at(then)},${at(otherwise)})`,
    Match: ({ on, cases, otherwise }) =>
      `match(${at(on)},${cases.map(([value, then]) => `${JSON.stringify(value)}:${at(then)}`).join(',')}${Option.match(
        otherwise,
        { onNone: () => '', onSome: rest => `,_:${at(rest)}` },
      )})`,
    Opaque: ({ name, gives, run }) => `opaque#${identityOf(run)}:${gives.kind}:${name}`,
    Rows: rows => {
      const inner = [...scope, rows.binder]
      const body = (part: Node): string => within(part, inner, read)
      const optional = Option.match({ onNone: () => '', onSome: body })
      // A fold with a reading of its own is named by its identity, as an `Opaque` node's function is.
      const own = Option.isSome(ownerOf(rows.fold)) ? `#${identityOf(rows.fold)}` : ''
      return `rows.${rows.fold.id}${own}(${RowsOver.$match(rows.over, {
        List: ({ list }) => at(list),
        Related: ({ of, relation }) => relatedKey(at(of), relation),
      })};${optional(rows.where)};${optional(rows.value)};${rows.set.map(([field, value]) => `${JSON.stringify(field)}:${body(value)}`).join(',')}${rows.op === undefined ? '' : `;${opKey(rows.op)}`})`
    },
  })
}

/** The structural key under the binders in `scope`, innermost last. */
export const keyWithin = (node: Node, scope: ReadonlyArray<Binder>): string =>
  within(node, scope, pathKeyWithin)

/** The read-aware key under the given binders, innermost last. */
export const termKeyWithin = (node: Node, scope: ReadonlyArray<Binder>): string =>
  within(node, scope, pathTermWithin)

/** Structural identity including how every path reads its value. */
export const termKey = (node: Node): string => rootKey(node, termKeyWithin, terms)

/** Whether two terms have the same structure and read forms. */
export const sameTerm = (left: Node, right: Node): boolean => termKey(left) === termKey(right)

const literalWithin = (node: Lit): string => litKey(node.value)

/** Only the literal arm of the key reader is needed to print or compare a literal. */
export const literalKey = (node: Node): string => {
  if (!isAuthentic('node', node) || node._tag !== 'Lit') throw new TypeError('expected a literal')
  return rootKey(node, literalWithin)
}
