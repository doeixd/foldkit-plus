/** A node as the laws see one (`Node.View`): what is known of it, and whether it may refuse. */
import { Option, Schema, type SchemaAST } from 'effect'
import type { Authentic } from '../made.js'
import * as Node from '../node.js'
import { sameTerm } from '../nodeKey.js'
import type { ForeignImplementations } from './eval.js'
import type { Trace } from './factQuery.js'
import type { ObservedRewritePolicy } from './factSource.js'
import { callCannotRefuse, cannotRefuse, isPortableRead, isSafeRead, kindOf } from './kind.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'

const astOfNode = (node: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$is('Path')(node)
    ? node.ast
    : Node.$is('Call')(node) && Node.isForeign(node.op) && node.op.result !== undefined
      ? // A foreign call may evaluate to null (strict null propagation or implementation returning null).
        Option.some(Schema.NullOr(node.op.result).ast)
      : Option.none()

/** A node as the laws see it, before a policy says which foreign calls cannot refuse. */
export const nodeView: Node.View<Node.Node> = {
  known: node => (Node.$is('Lit')(node) ? Option.some(node.value) : Option.none()),
  kind: kindOf,
  cannotRefuse,
  isRead: Node.$is('Path'),
  isPortableRead,
  safe: isSafeRead,
  unary: node =>
    Node.$is('Call')(node) && node.args.length === 1
      ? {
          id: Node.isForeign(node.op) ? Node.foreignName(node.op) : node.op.id,
          arg: node.args[0]!,
        }
      : undefined,
  same: sameTerm,
  ast: astOfNode,
}

export type BoundHint = { readonly lowerBound: number; readonly cannotRefuse: boolean }

/** `nodeView` where `rewritePolicy` says which foreign calls cannot refuse, and `bounds` what is known of the terms visited. */
export const viewFor = (
  foreign: Authentic<ForeignImplementations>,
  rewritePolicy?: Authentic<ForeignRewritePolicy>,
  trace?: Trace,
  bounds?: WeakMap<Node.Node, BoundHint>,
): Node.View<Node.Node> => {
  const observed: (ObservedRewritePolicy & Authentic<ForeignRewritePolicy>) | undefined =
    rewritePolicy
  const nodeCannotRefuse = (node: Node.Node): boolean => {
    const hinted = bounds?.get(node)
    if (hinted !== undefined) return hinted.cannotRefuse
    if (!Node.$is('Call')(node)) return cannotRefuse(node)
    if (Node.isForeign(node.op)) {
      if (observed === undefined) return false
      if (trace !== undefined && observed.callCannotRefuseObserved !== undefined) {
        return observed.callCannotRefuseObserved(residualView, node.op, node.args, foreign, {
          onClaimApplied: (op, claim, assurance, evidence) => {
            trace.pendingTotals.push({ term: node, op, claim, assurance, evidence })
          },
          onClaimLeftAlone: () => {},
        })
      }
      return observed.callCannotRefuse(residualView, node.op, node.args, foreign)
    }
    return (
      cannotRefuse(node) ||
      callCannotRefuse(
        node.op,
        node.args.map(arg => [nodeCannotRefuse(arg), kindOf(arg)] as const),
      )
    )
  }
  const residualView: Node.View<Node.Node> = {
    ...nodeView,
    cannotRefuse: nodeCannotRefuse,
    lowerBound: node => Option.map(Option.fromUndefinedOr(bounds?.get(node)), b => b.lowerBound),
  }
  return residualView
}
