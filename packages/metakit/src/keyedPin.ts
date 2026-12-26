/**
 * Which row of a keyed list a fold's test can pass: the pin a held list reads
 * off a `Rows` node, so evaluation finds that row through the list's index.
 * A held list carries it (`HeldList.pinOf`), so a page that holds no keyed
 * list keeps none of it.
 */
import { Option } from 'effect'
import { givesKey } from './keyRead.js'
import type { StructuredKey } from './keySelection.js'
import * as Node from './node.js'
import { cannotRefuse, kindOf } from './ops/kind.js'

/** A conjunct that can neither refuse on its own nor make enclosing `bool.and` refuse `ill-typed`. */
export const safeConjunct = (node: Node.Node): boolean =>
  cannotRefuse(node) && Option.exists(kindOf(node), kind => kind === 'boolean')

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
  /** Index equality answers the entire structured test when its pin is exact. */
  readonly exact?: boolean
}

const callOf = (node: Node.Node, id: Node.CoreOpId): ReadonlyArray<Node.Node> | undefined =>
  Node.$is('Call')(node) && node.op.id === id ? node.args : undefined

const keyFieldOf = (node: Node.Node, binder: Node.Binder): string | undefined =>
  Node.$is('Path')(node) &&
  node.bound === binder &&
  node.segments.length === 1 &&
  givesKey(node.forms, node.ast)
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
    // `false and x` is refused where `x` is, or where `x` is non-boolean (`ill-typed`), so any unsafe conjunct must be read on every row.
    if (found !== undefined)
      return conjuncts.every(other => other === conjunct || safeConjunct(other)) ? found : undefined
  }
  return undefined
}

const pins = new WeakMap<Node.Rows, Option.Option<Pin>>() // state: each node's pin, read once; a node never changes

const pinsByKey = new WeakMap<StructuredKey, WeakMap<Node.Rows, Option.Option<Pin>>>() // state: each structured key's pins, kept here so no list that carries the key reaches them; each dies with its key

const pinsOf = (structured: StructuredKey): WeakMap<Node.Rows, Option.Option<Pin>> => {
  const known = pinsByKey.get(structured)
  if (known !== undefined) return known
  const made = new WeakMap<Node.Rows, Option.Option<Pin>>()
  pinsByKey.set(structured, made)
  return made
}

/** The pin of `rows`'s test, recognised once per node and key declaration. */
export const pinOf = (rows: Node.Rows, structured?: StructuredKey): Option.Option<Pin> => {
  const cache = structured === undefined ? pins : pinsOf(structured)
  const known = cache.get(rows)
  if (known !== undefined) return known
  const found = Option.flatMap(rows.where, test => {
    const inner = callOf(test, 'bool.not')
    const negated = inner?.length === 1
    const operand = negated ? inner[0]! : test
    const compared = negated ? callOf(operand, 'eq.is') : undefined
    const right = compared?.[1]
    const subject =
      compared?.length === 2 &&
      right !== undefined &&
      Node.$is('Lit')(right) &&
      right.value === true
        ? compared[0]!
        : operand
    const pin =
      structured === undefined
        ? pinned(subject, rows.binder)
        : structured.pin(subject, rows.binder, safeConjunct)
    return pin === undefined ? Option.none() : Option.some({ ...pin, negated })
  })
  cache.set(rows, found)
  return found
}
