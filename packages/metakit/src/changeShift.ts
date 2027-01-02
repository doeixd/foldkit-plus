/**
 * A delta carried through a value's operators. Where a value is integer
 * arithmetic (`+`, `-`, negation, `*`) over paths, the change of each path the
 * step writes is carried up through each operator by its rule: the change of
 * a sum is the sum of the changes, of a product `Δa·b + a′·Δb`. The result is
 * a term over the step's environment read before it commits, and the value
 * after the step is the value before plus it wherever no part of the three
 * leaves the safe range, which the caller shows.
 */
import { Option, Result } from 'effect'
import { linearForm, type LinearForm } from './changeLinear.js'
import * as Node from './node.js'
import { addOp, mulOp, negOp, subOp } from './ops/arith.js'
import { withValues } from './replaceReads.js'

const text = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const call = (op: Node.AnyOp, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op, args })

/** The paths `node` reads, by their text. */
const pathsOf = (node: Node.Node, into: Map<string, Node.Node>): Map<string, Node.Node> => {
  if (Node.$is('Path')(node)) into.set(text(node.segments), node)
  if (Node.$is('Call')(node)) for (const arg of node.args) pathsOf(arg, into)
  return into
}

/** `form` written back as a term over the paths in `paths`. */
const termOf = (form: LinearForm, paths: ReadonlyMap<string, Node.Node>): Node.Node | undefined => {
  const parts: Array<Node.Node> = []
  for (const [read, coefficient] of form.terms) {
    const path = paths.get(text(read))
    if (path === undefined) return undefined
    parts.push(coefficient === 1 ? path : call(mulOp, path, Node.Lit({ value: coefficient })))
  }
  if (form.constant !== 0 || parts.length === 0) parts.push(Node.Lit({ value: form.constant }))
  return parts.reduce((total, part) => call(addOp, total, part))
}

/** The change of a written path: its new value less its old, as a linear term where it is one. */
const written = (path: Node.Node, value: Node.Node): Node.Node => {
  const change = call(subOp, value, path)
  return Option.match(linearForm(change), {
    onNone: () => change,
    onSome: form => termOf(form, pathsOf(change, new Map())) ?? change,
  })
}

const isZero = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === 0

/**
 * The change of `before` (prefixed into the step's environment) when each
 * path in `values` takes its value there: none where an operator has no rule,
 * `0` where nothing it reads is written.
 */
export const carried = (
  before: Node.Node,
  values: ReadonlyMap<string, Node.Node>,
): Option.Option<Node.Node> => {
  const after = (node: Node.Node): Node.Node | undefined =>
    Result.getOrUndefined(
      withValues(node, read => Option.fromUndefinedOr(values.get(text(read.segments)))),
    )
  const zero = Node.Lit({ value: 0 })
  const change = (node: Node.Node): Node.Node | undefined => {
    if (Node.$is('Lit')(node)) return zero
    if (Node.$is('Path')(node)) {
      const value = after(node)
      return value === undefined ? undefined : value === node ? zero : written(node, value)
    }
    if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return undefined
    const [a, b] = node.args
    const da = a === undefined ? undefined : change(a)
    const db = b === undefined ? undefined : change(b)
    switch (node.op.id) {
      case 'num.neg':
        return da === undefined ? undefined : isZero(da) ? zero : call(negOp, da)
      case 'num.add':
      case 'num.sub': {
        if (da === undefined || db === undefined) return undefined
        if (isZero(db)) return da
        if (isZero(da)) return node.op.id === 'num.add' ? db : call(negOp, db)
        return call(node.op, da, db)
      }
      case 'num.mul': {
        if (da === undefined || db === undefined) return undefined
        const left = isZero(da) ? undefined : call(mulOp, da, b!)
        const first = isZero(da) ? a! : after(a!)
        if (first === undefined) return undefined
        const right = isZero(db) ? undefined : call(mulOp, first, db)
        if (left === undefined) return right ?? zero
        return right === undefined ? left : call(addOp, left, right)
      }
      default:
        return undefined
    }
  }
  return Option.fromUndefinedOr(change(before))
}
