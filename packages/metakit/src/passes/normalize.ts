/**
 * Normalize, the rewrite every target's front ends with: a literal of `-0`
 * becomes `0` and one of `undefined` becomes `null`, which is what evaluation
 * reads them as (`valueOf`), so no target canonicalizes a literal itself. Only
 * a literal node's own value changes, never one inside a list or a record,
 * which evaluation gives back as written. A node with nothing to change comes
 * back as the same node.
 */
import { Option, Result } from 'effect'
import * as Node from '../node.js'
import * as Pass from './pass.js'

const known = new WeakMap<Node.Node, Node.Node>() // state: each node's normal form, kept once worked out (a node never changes); a normal form maps to itself

const same = (a: ReadonlyArray<Node.Node>, b: ReadonlyArray<Node.Node>): boolean =>
  a.every((node, index) => node === b[index])

const rebuilt = (node: Node.Node): Node.Node =>
  Node.$match(node, {
    Lit: lit => {
      if (lit.value === undefined) return Node.Lit({ value: null })
      if (Object.is(lit.value, -0)) return Node.Lit({ value: 0 })
      return lit
    },
    Path: path => path,
    Opaque: opaque => opaque,
    Call: call => {
      const args = call.args.map(normalize)
      return same(args, call.args) ? call : Node.Call({ op: call.op, args })
    },
    If: branch => {
      const parts = [branch.cond, branch.then, branch.otherwise]
      const [cond, then, otherwise] = parts.map(normalize)
      return same([cond!, then!, otherwise!], parts)
        ? branch
        : Node.If({ cond: cond!, then: then!, otherwise: otherwise! })
    },
    Match: match => {
      const parts = [
        match.on,
        ...match.cases.map(([, arm]) => arm),
        ...Option.toArray(match.otherwise),
      ]
      return same(parts.map(normalize), parts)
        ? match
        : Node.Match({
            on: normalize(match.on),
            cases: match.cases.map(([value, arm]) => [value, normalize(arm)] as const),
            otherwise: Option.map(match.otherwise, normalize),
          })
    },
    Rows: rows => {
      const parts = [Node.rowsSource(rows.over), ...Node.rowsBody(rows)]
      return same(parts.map(normalize), parts) ? rows : Node.mapRows(rows, normalize, normalize)
    },
  })

/** A rebuilt node keeps the label its original carried. */
const relabelled = (from: Node.Node, to: Node.Node): Node.Node =>
  to === from || from.label === undefined || to.label === from.label
    ? to
    : Object.freeze(
        Object.assign(Object.create(Object.getPrototypeOf(to)) as Node.Node, to, {
          label: from.label,
        }),
      )

/** `node` with each literal of `-0` written `0` and each of `undefined` written `null`. */
export const normalize = (node: Node.Node): Node.Node => {
  const found = known.get(node)
  if (found !== undefined) return found
  const normal = relabelled(node, rebuilt(node))
  known.set(node, normal)
  known.set(normal, normal)
  return normal
}

export const pass = Pass.rewrite<Node.Node>({
  id: 'metakit.normalize',
  version: 1,
  run: node => Result.succeed(normalize(node)),
})
