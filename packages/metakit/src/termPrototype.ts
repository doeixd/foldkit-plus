/** A rewrite may change a literal or a path into any expression. Its readers follow the new node. */
import { Equal, Hash, Inspectable } from 'effect'
import * as Node from './node.js'
import { literalKey, termKey } from './nodeKey.js'
import type { Expr } from './path.js'
import { freeze } from './platform.js'
import { type Authentic, made } from './made.js'
import { ownNode } from './nodeTree.js'
import { ExprTypeId, NodeKey, isExpr, nodeOf } from './term.js'

const prototypeFor = (key: typeof Node.key, identity: typeof Node.key) => {
  function shown(this: Expr<never, unknown>): string {
    return `Expr(${key(nodeOf(this))})`
  }

  return freeze({
    [Symbol.toPrimitive]: shown,
    [Equal.symbol](this: Expr<never, unknown>, that: unknown): boolean {
      if (!isExpr(that)) return false
      const left = nodeOf(this)
      const id = identity(left)
      const right = nodeOf(that)
      return left._tag === right._tag && id === identity(right)
    },
    [Hash.symbol](this: Expr<never, unknown>): number {
      return Hash.string(termKey(nodeOf(this)))
    },
    [Inspectable.NodeInspectSymbol]: shown,
  })
}

const general = /* @__PURE__ */ prototypeFor(Node.key, termKey)
export const asLiteral = /* @__PURE__ */ prototypeFor(literalKey, literalKey)

export const wrapped = <Env, A, Own extends object = {}>(
  exprProto: object,
  node: Authentic<Node.Node> | Node.Lit,
  own?: Own,
): Expr<Env, A> & Own =>
  made(
    'term',
    Object.assign(Object.create(exprProto) as Expr<Env, A> & Own, own, {
      // cast: phantom brand: the type says what the expression reads and gives, which no value holds.
      [ExprTypeId]: undefined as never,
      [NodeKey]: node,
    }),
  )

/**
 * Wrap a `Node` as a typed `Expr<Env, A>`, frozen; throws where this copy of MetaKit did not make it. `own` holds the fields a
 * layer's own terms carry beside the node (a rule's name): given here, since a
 * copy of a term with a field added is no term.
 */
export const wrap = <Env, A, Own extends object = {}>(
  node: Node.Node,
  own?: Own,
): Expr<Env, A> & Own => wrapped(general, ownNode(node), own)
