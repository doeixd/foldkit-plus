/**
 * Walking expressions and folds for read dependencies, separating what a fold's
 * source expression reads from the list places that supply its elements.
 */
import { Option } from 'effect'
import { pinOf } from './keyedPin.js'
import * as Node from './node.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import { EVERY } from './pathSegments.js'
import { Dynamic, type Place } from './place.js'

/** Places always read or possibly read. An absent `may` means unknown reads. */
export interface Reads {
  readonly must: ReadonlyArray<Place>
  readonly may: Option.Option<ReadonlyArray<Place>>
}

export interface Found {
  readonly place: Place
  readonly must: boolean
}

export interface Bound {
  readonly bases: ReadonlyArray<Place>
  readonly must: boolean
  readonly read: () => void
}

/** Folds that cannot stop at the first answer. */
const scansEvery = new Set<Node.RowsFold>(['count', 'sum', 'min', 'max', 'reduce', 'keep', 'patch'])

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

/**
 * The key declaration carried by a list expression for footprint soundness.
 * `If` only inherits one arm's declaration when the opposite arm is a null
 * literal; mixing a keyed list with an unkeyed list yields `undefined`.
 */
export const declaredKeyOfList = (node: Node.Node): ReturnType<typeof keyDeclarationOfNode> => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? declaredKeyOfList(node.over.list)
      : undefined
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return declaredKeyOfList(node.args[0]!)
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return declaredKeyOfList(node.then)
    if (isLit(node.cond, false)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.then)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.otherwise)) return declaredKeyOfList(node.then)
    const left = declaredKeyOfList(node.then)
    const right = declaredKeyOfList(node.otherwise)
    return left !== undefined &&
      right !== undefined &&
      left.field === right.field &&
      left.structured === right.structured
      ? left
      : undefined
  }
  return Node.$is('Path')(node) ? keyDeclarationOfNode(node) : undefined
}

type KeyPlace = Extract<Dynamic, { readonly _tag: 'Key' }>

/** A negated pin can select a single row to exclude only for `keep`. */
export const keyOf = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): Option.Option<KeyPlace> =>
  Option.flatMap(pinOf(rows, declared?.structured), found => {
    if (
      (found.negated && rows.fold.id !== 'keep') ||
      (declared !== undefined && declared.field !== found.field)
    )
      return Option.none()
    const { field, value } = found
    const parts = declared?.structured?.parts(value)
    return Option.some(
      parts === undefined ? Dynamic.Key({ field, value }) : Dynamic.Key({ field, value, parts }),
    )
  })

const isNegatedPin = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): boolean =>
  declared !== undefined && Option.exists(pinOf(rows, declared.structured), found => found.negated)

export const changesKey = (
  rows: Node.Rows,
  declared: ReturnType<typeof keyDeclarationOfNode>,
): boolean => {
  const fields =
    declared !== undefined
      ? (declared.structured?.fields ?? [declared.field])
      : Option.match(pinOf(rows), {
          onNone: () => [],
          onSome: found => [found.field],
        })
  return rows.set.some(([field]) => fields.includes(field))
}

/** Return the list places that supply elements. Report predicates, conditions and operands as reads. */
const listProvenance = (
  node: Node.Node,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
): ReadonlyArray<Found> =>
  Node.$match(node, {
    Path: ({ segments, bound }) => {
      if (bound === undefined) return [{ place: segments, must: must && !inBody }]
      const element = scope.get(bound)
      if (element === undefined) return []
      element.read()
      return element.bases.map(base => ({
        place: [...base, ...segments],
        must: must && element.must,
      }))
    },
    If: ({ cond, then, otherwise }) => {
      walk(cond, must, inBody, scope, out, unknown)
      if (isLit(cond, true)) return listProvenance(then, must, inBody, scope, out, unknown)
      if (isLit(cond, false)) return listProvenance(otherwise, must, inBody, scope, out, unknown)
      if (Node.$is('Lit')(cond)) return []
      return [
        ...listProvenance(then, false, inBody, scope, out, unknown),
        ...listProvenance(otherwise, false, inBody, scope, out, unknown),
      ]
    },
    Match: ({ on, cases, otherwise }) => {
      walk(on, must, inBody, scope, out, unknown)
      return [
        ...cases.flatMap(([, arm]) => listProvenance(arm, false, inBody, scope, out, unknown)),
        ...Option.toArray(otherwise).flatMap(arm =>
          listProvenance(arm, false, inBody, scope, out, unknown),
        ),
      ]
    },
    Rows: inner => {
      if (inner.fold.id === 'keep' || inner.fold.id === 'patch') {
        return walkRows(inner, must, inBody, scope, out, unknown, false).map(({ place }) => ({
          place,
          must: false,
        }))
      }
      walk(inner, must, inBody, scope, out, unknown)
      return []
    },
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && op.id === 'arr.with' && args.length === 3) {
        const lists = listProvenance(args[0]!, false, inBody, scope, out, unknown)
        walk(args[1]!, must, inBody, scope, out, unknown)
        walk(args[2]!, must, inBody, scope, out, unknown)
        return lists
      }
      if (!Node.isForeign(op) && op.id === 'null.coalesce') {
        return args.flatMap(arg => listProvenance(arg, false, inBody, scope, out, unknown))
      }
      for (const arg of args) walk(arg, must, inBody, scope, out, unknown)
      return []
    },
    Lit: () => [],
    Opaque: () => {
      walk(node, must, inBody, scope, out, unknown)
      return []
    },
  })

/** Report what a fold reads and return the list places available to an enclosing fold. */
export const walkRows = (
  rows: Node.Rows,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
  returnsRows: boolean,
): ReadonlyArray<Found> => {
  const sources = listProvenance(Node.rowsSource(rows.over), must, inBody, scope, out, unknown)
  const lists = sources.map(({ place, must: held }) => ({
    place: Node.RowsOver.$match(rows.over, {
      List: () => place,
      Related: ({ relation }) => [...place, Node.relatedSegment(relation)],
    }),
    must: held,
  }))
  const declared = Node.RowsOver.$is('List')(rows.over)
    ? declaredKeyOfList(rows.over.list)
    : undefined
  const key = declared === undefined ? Option.none<KeyPlace>() : keyOf(rows, declared)
  const scans = Option.isNone(key) && scansEvery.has(rows.fold.id)
  const listMust = lists.every(list => list.must)
  const bases = lists.map(({ place }) => [...place, Option.getOrElse(key, () => EVERY)])
  // The inner list may be empty, leaving the enclosing element unread.
  const outer = new Map(Array.from(scope, ([binder, bound]) => [binder, { ...bound, must: false }]))
  const bodyOf = (part: Node.Node, partMust: boolean): boolean => {
    let used = false
    const own: Bound = { bases, must: listMust && partMust, read: () => (used = true) }
    walk(part, true, true, new Map([...outer, [rows.binder, own]]), out, unknown)
    return used
  }
  let readsElement = false
  if (Option.isSome(key)) {
    // Finding a row depends on its lookup value and the list's keys.
    walk(key.value.value, false, inBody, scope, out, unknown)
    for (const { place } of lists)
      for (const field of declared?.structured?.fields ?? [key.value.field])
        out({ place: [...place, EVERY, field], must: false })
  }
  for (const where of Option.toArray(rows.where))
    readsElement = bodyOf(where, scans) || readsElement
  const all = scans && Option.isNone(rows.where)
  for (const value of Option.toArray(rows.value)) readsElement = bodyOf(value, all) || readsElement
  for (const [, set] of rows.set) readsElement = bodyOf(set, all) || readsElement
  // A patch that changes a key part moves the row to a new key, copying its other fields.
  if (rows.fold.id === 'patch' && changesKey(rows, declared))
    for (const base of bases) out({ place: base, must: false })
  if (returnsRows && readsElement) {
    // A patch carries every row through, and a negated keep returns rows outside its pin.
    if (rows.fold.id === 'patch' || (rows.fold.id === 'keep' && isNegatedPin(rows, declared))) {
      for (const { place } of lists) out({ place: [...place, EVERY], must: false })
    } else if (rows.fold.id === 'keep' || (rows.fold.id === 'find' && Option.isNone(rows.value))) {
      for (const base of bases) out({ place: base, must: false })
    }
  }
  // A body that reads nothing of its element still reads which elements there are.
  if (!readsElement) for (const list of lists) out(list)
  return lists
}

/** Report reads and their certainty. A branch is read only when taken. */
export const walk = (
  node: Node.Node,
  must: boolean,
  inBody: boolean,
  scope: ReadonlyMap<Node.Binder, Bound>,
  out: (found: Found) => void,
  unknown: () => void,
): void => {
  const visit = (current: Node.Node, certain: boolean): void =>
    walk(current, certain, inBody, scope, out, unknown)
  Node.$match(node, {
    Lit: () => {},
    Path: ({ segments, bound }) => {
      if (bound === undefined) {
        out({ place: segments, must: must && !inBody })
        return
      }
      const element = scope.get(bound)
      if (element === undefined) return
      element.read()
      for (const base of element.bases)
        out({ place: [...base, ...segments], must: must && element.must })
    },
    Call: ({ args }) => {
      for (const arg of args) visit(arg, must)
    },
    If: ({ cond, then, otherwise }) => {
      visit(cond, must)
      if (isLit(cond, true)) visit(then, must)
      else if (isLit(cond, false)) visit(otherwise, must)
      else if (!Node.$is('Lit')(cond)) {
        visit(then, false)
        visit(otherwise, false)
      }
    },
    Match: ({ on, cases, otherwise }) => {
      visit(on, must)
      for (const [, arm] of cases) visit(arm, false)
      if (Option.isSome(otherwise)) visit(otherwise.value, false)
    },
    Opaque: ({ reads }) => {
      if (Option.isNone(reads)) {
        unknown()
        return
      }
      // What an opaque term declares is a bound, not a read it is held to.
      for (const segments of reads.value) out({ place: segments, must: false })
    },
    Rows: rows => {
      walkRows(rows, must, inBody, scope, out, unknown, true)
    },
  })
}

const placeKey = (place: Place): string =>
  JSON.stringify(
    place.map(segment =>
      typeof segment === 'string'
        ? segment
        : Dynamic.$match(segment, {
            Key: ({ field, value }) => ['key', field, Node.key(value)],
            At: ({ index }) => ['at', Node.key(index)],
          }),
    ),
  )

/** A definite read supersedes a possible read at the same place. */
export const collector = () => {
  const seen = new Map<string, Found>()
  let isUnknown = false
  return {
    out: (found: Found): void => {
      const k = placeKey(found.place)
      const known = seen.get(k)
      if (known === undefined || (!known.must && found.must)) seen.set(k, found)
    },
    unknown: (): void => {
      isUnknown = true
    },
    reads: (): Reads => {
      const all = Array.from(seen.values())
      return {
        must: all.filter(found => found.must).map(found => found.place),
        may: isUnknown
          ? Option.none()
          : Option.some(all.filter(found => !found.must).map(found => found.place)),
      }
    },
  }
}

const exprMemo = new WeakMap<Node.Node, Reads>() // state: reads cached by immutable node identity

/** The dependencies of an expression. */
export const readsOf = (expr: { readonly node: Node.Node }): Reads => {
  const known = exprMemo.get(expr.node)
  if (known !== undefined) return known
  const found = collector()
  walk(expr.node, true, false, new Map(), found.out, found.unknown)
  const reads = found.reads()
  exprMemo.set(expr.node, reads)
  return reads
}
