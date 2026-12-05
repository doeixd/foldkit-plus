/**
 * Which row of a keyed list a fold's test can pass: the pin a held list reads
 * off a `Rows` node, so evaluation finds that row through the list's index.
 * A held list carries it (`HeldList.pinOf`), so a page that holds no keyed
 * list keeps none of it.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import { cannotRefuse } from './ops/kind.js'

/**
 * A test that pins a list's key: `is(each.k, v)`, a conjunction holding
 * one whose other conjuncts cannot refuse (`Kind.cannotRefuse`: one that may
 * would refuse the scan on another row, where `false and x` is refused), or
 * `if(pin, x, false)`, which asks `x` of no other row (`Machine.each`'s guard), where
 * `v` reads no row (`Node.unbound`). On a list whose keys are unique only the
 * row whose key is `v` can pass it, whatever the list is held as. `negated`
 * where the test is that pin's negation (`not(is(each.k, v))`, or
 * `not(is(is(each.k, v), true))` as `Transition.remove` writes it), which every
 * row but that one passes.
 */
export interface Pin {
  readonly field: string
  readonly value: Node.Node
  readonly negated: boolean
}

const callOf = (node: Node.Node, id: Node.CoreOpId): ReadonlyArray<Node.Node> | undefined =>
  Node.$is('Call')(node) && node.op.id === id ? node.args : undefined

const keyFieldOf = (node: Node.Node, binder: Node.Binder): string | undefined =>
  Node.$is('Path')(node) && node.bound === binder && node.segments.length === 1
    ? node.segments[0]
    : undefined

const pinned = (test: Node.Node, binder: Node.Binder): Omit<Pin, 'negated'> | undefined => {
  const is = callOf(test, 'eq.is')
  if (is !== undefined && is.length === 2) {
    const [left, right] = is as readonly [Node.Node, Node.Node]
    const field = keyFieldOf(left, binder)
    if (field !== undefined && Option.isNone(Node.unbound(right))) return { field, value: right }
    const flipped = keyFieldOf(right, binder)
    if (flipped !== undefined && Option.isNone(Node.unbound(left)))
      return { field: flipped, value: left }
    return undefined
  }
  // `if pin then x else false` asks `x` of the pinned row alone, so `x` may refuse.
  if (Node.$is('If')(test))
    return Node.$is('Lit')(test.otherwise) && test.otherwise.value === false
      ? pinned(test.cond, binder)
      : undefined
  const conjuncts = callOf(test, 'bool.and')
  if (conjuncts === undefined) return undefined
  for (const conjunct of conjuncts) {
    const found = pinned(conjunct, binder)
    // `false and x` is refused where `x` is, so a conjunct that may refuse on another row is read on every row.
    if (found !== undefined)
      return conjuncts.every(other => other === conjunct || cannotRefuse(other)) ? found : undefined
  }
  return undefined
}

const pins = new WeakMap<Node.Rows, Option.Option<Pin>>() // state: each node's pin, read once; a node never changes

/** The pin of `rows`'s test, recognised once per node. */
export const pinOf = (rows: Node.Rows): Option.Option<Pin> => {
  const known = pins.get(rows)
  if (known !== undefined) return known
  const found = Option.flatMap(rows.where, test => {
    const inner = callOf(test, 'bool.not')
    if (inner === undefined || inner.length !== 1)
      return Option.fromUndefinedOr(pinned(test, rows.binder)).pipe(
        Option.map(pin => ({ ...pin, negated: false })),
      )
    const compared = callOf(inner[0]!, 'eq.is')
    const operand =
      compared !== undefined &&
      compared.length === 2 &&
      Node.$is('Lit')(compared[1]!) &&
      compared[1].value === true
        ? compared[0]!
        : inner[0]!
    return Option.fromUndefinedOr(pinned(operand, rows.binder)).pipe(
      Option.map(pin => ({ ...pin, negated: true })),
    )
  })
  pins.set(rows, found)
  return found
}
