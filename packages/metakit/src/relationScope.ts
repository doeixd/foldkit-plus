/**
 * Visibility scope types (`FoldScope`, `ScopedRelation`) and read-rule
 * rebinding for scoped `Relation.*` folds. Pure value module with zero policy
 * or reader imports.
 */
import { Match, Option } from 'effect'
import * as Node from './node.js'
import { coalesceOp } from './ops/optOps.js'
import type { ListRelation, Relation } from './relation.js'

/** Visibility scope attached to a related-row fold (`Policy.readable` or `Policy.allRows`). */
export type FoldScope =
  | {
      readonly _tag: 'Readable'
      readonly relation: string
      readonly policyRule: string
      readonly readRule: Node.Node
    }
  | {
      readonly _tag: 'AllRows'
      readonly relation: string
      readonly disclosure: string
    }

/** A `Relation` or `ListRelation` carrying an explicit visibility `scope`. */
export interface ScopedRelation<To, From, EL = unknown> {
  readonly _tag: 'ScopedRelation'
  readonly source: Relation<To, From> | ListRelation<To, From, EL>
  readonly scope: FoldScope
  readonly _env?: (env: EL) => void
}

const rebindRow = (env: unknown, nextRow: unknown): unknown => {
  if (env === null || typeof env !== 'object') return { row: nextRow }
  const out: Record<PropertyKey, unknown> = { ...(env as Record<string, unknown>), row: nextRow }
  for (const sym of Object.getOwnPropertySymbols(env)) {
    out[sym] = (env as Record<symbol, unknown>)[sym]
  }
  return out
}

const rebindReadRule = (readRule: Node.Node, binder: Node.Binder): Node.Node =>
  Node.rewriteReads(
    path =>
      path.segments[0] === 'row'
        ? Node.Path({
            segments: path.segments.slice(1),
            ast: path.ast,
            bound: binder,
            ...(path.set === undefined ? {} : { set: path.set }),
          })
        : path,
    ({ name, reads, run }) =>
      Node.Opaque({
        name,
        reads: Option.map(reads, list => list.filter(s => s[0] !== 'row')),
        run: (env, foreign, evaluate) =>
          run(rebindRow(env, Node.element(env, binder)), foreign, evaluate),
      }),
  )(readRule)

/** Wrap a fold's optional `testNode` with `scope`'s visibility gate when `scope` is `Readable`. */
export const scopedWhere = (
  fold: Node.Fold,
  binder: Node.Binder,
  testNode: Option.Option<Node.Node>,
  scope: FoldScope | undefined,
): Option.Option<Node.Node> => {
  if (scope === undefined) return testNode
  return Match.valueTags(scope, {
    AllRows: () => testNode,
    Readable: ({ readRule }) => {
      const visible = Node.Call({
        op: coalesceOp,
        args: [rebindReadRule(readRule, binder), Node.Lit({ value: false })],
      })
      return Option.some(
        Node.If({
          cond: visible,
          then: Option.getOrElse(testNode, () => Node.Lit({ value: true })),
          otherwise: Node.Lit({ value: fold.id === 'every' }),
        }),
      )
    },
  })
}
