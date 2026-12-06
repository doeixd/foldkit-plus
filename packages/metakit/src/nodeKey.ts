/** A node's key: the string equal for two nodes exactly when they are the same term. */
import { Option } from 'effect'
import { foreignName, isForeign, type AnyOp } from './nodeOps.js'
import { isPlainObject } from './plain.js'
import { $match, RowsOver, relatedSegment, type Binder, type Node } from './nodeTree.js'

const identities = new WeakMap<object, number>() // state: numbers an object for the keys of this copy only, weakly held; a key that names one is a value of one process and is never stored, and two copies number apart and never compare keys
let nextIdentity = 0 // state: the next number of `identities`; nothing a caller writes or names, and a number is read only through a key of the copy that gave it

const identityOf = (value: object): number => {
  let id = identities.get(value)
  if (id === undefined) {
    nextIdentity += 1
    id = nextIdentity
    identities.set(value, id)
  }
  return id
}

/** A literal's key: by content for JSON-shaped values, by identity for everything else. */
const litKey = (value: unknown): string => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return `number:${value === 0 ? '0' : String(value)}`
  if (typeof value === 'bigint') return `bigint:${value}`
  if (typeof value === 'string' || typeof value === 'boolean') {
    return `${typeof value}:${JSON.stringify(value)}`
  }
  if (typeof value === 'symbol') {
    throw new Error(
      '[metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key',
    )
  }
  if (Array.isArray(value)) return `[${value.map(litKey).join(',')}]`
  if (typeof value === 'object' && isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map(k => `${JSON.stringify(k)}:${litKey(value[k])}`)
      .join(',')}}`
  }
  return `ref#${identityOf(value)}`
}

/** An operator's name in a key: a foreign one's with its version, so two versions are two terms. */
const opKey = (op: AnyOp): string => (isForeign(op) ? foreignName(op) : op.id)

/**
 * A string equal for two nodes exactly when they are the same term: the key
 * by which partial evaluation removes duplicates and the checkers name terms.
 * Two opaque nodes are one term only when they share their function.
 *
 * A bound read is written as its distance, `^n`, the folds between it and
 * the one that binds it, so two folds that differ only in their binder have
 * one key wherever they sit; a read whose binder is outside `node` is
 * `^#id`, a value of this process, as an opaque node's key is.
 */
export const key = (node: Node): string => {
  let known = keys.get(node)
  if (known === undefined) {
    known = keyWithin(node, [])
    keys.set(node, known)
  }
  return known
}

// A node is never changed once built, so its key is read once: the checkers ask it of the same
// large terms in every round of a propagation.
const keys = new WeakMap<Node, string>() // state: each node's key, weakly held; a node is immutable, so a stored key is the one a fresh read would give

/** `node`'s key as a part of a term whose folds around it bind `scope`, innermost last. */
export const keyWithin = (
  node: Node,
  scope: ReadonlyArray<Binder>,
  distinguishSet = false,
): string => {
  const at = (current: Node): string => keyWithin(current, scope, distinguishSet)
  return $match(node, {
    Lit: ({ value }) => litKey(value),
    Path: ({ segments, bound, set }) => {
      const read = `${distinguishSet && set !== undefined ? 'set' : ''}${JSON.stringify(segments)}`
      if (bound === undefined) return `$${read}`
      const index = scope.lastIndexOf(bound)
      return index === -1 ? `^#${identityOf(bound)}${read}` : `^${scope.length - 1 - index}${read}`
    },
    Call: ({ op, args }) => `${opKey(op)}(${args.map(at).join(',')})`,
    If: ({ cond, then, otherwise }) => `if(${at(cond)},${at(then)},${at(otherwise)})`,
    Match: ({ on, cases, otherwise }) =>
      `match(${at(on)},${cases.map(([value, then]) => `${JSON.stringify(value)}:${at(then)}`).join(',')}${Option.match(
        otherwise,
        { onNone: () => '', onSome: rest => `,_:${at(rest)}` },
      )})`,
    Opaque: ({ name, run }) => `opaque#${identityOf(run)}:${name}`,
    Rows: rows => {
      const inner = [...scope, rows.binder]
      const body = (part: Node): string => keyWithin(part, inner, distinguishSet)
      return `rows.${rows.fold.id}(${RowsOver.$match(rows.over, {
        List: ({ list }) => at(list),
        Related: ({ of, relation }) => `${at(of)}${JSON.stringify(relatedSegment(relation))}`,
      })};${Option.match(rows.where, { onNone: () => '', onSome: body })};${Option.match(
        rows.value,
        { onNone: () => '', onSome: body },
      )};${rows.set.map(([field, value]) => `${JSON.stringify(field)}:${body(value)}`).join(',')}${rows.op === undefined ? '' : `;${foreignName(rows.op)}`})`
    },
  })
}
