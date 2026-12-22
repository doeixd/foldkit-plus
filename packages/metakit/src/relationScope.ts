/**
 * Visibility scope types (`FoldScope`, `ScopedRelation`) and read-rule
 * rebinding for scoped `Relation.*` folds. Pure value module with zero policy
 * or reader imports.
 */
import { Match, Option } from 'effect'
import type { Types } from 'effect'
import { handedAsHeld } from './handedOver.js'
import * as Node from './node.js'
import { coalesceOp } from './ops/optOps.js'
import type { ListRelation, Relation } from './relation.js'

/**
 * The key of a relation's variance record. Declared here, the module every
 * maker of a relation source imports, so `relation.ts` and `policyScope.ts`
 * write one key with no cycle.
 */
export const RelationTypeId: unique symbol = Symbol.for('metakit/Relation') // global: a relation built by one copy of the package carries the key another copy's types name

/** What a relation source points at (`To`) and holds rows of (`From`); both are read, never written. */
export interface RelationVariance<out To, out From> {
  readonly _To: Types.Covariant<To>
  readonly _From: Types.Covariant<From>
}

/**
 * What each maker of a relation source writes at `RelationTypeId`. The record
 * is read only by the type checker, so the value is `undefined`.
 */
// cast: phantom record: the symbol property exists only in the type, never as a value.
export const relationRecord: never = undefined as never

/** What a relation points at: its parent rows. Over a union, any member's. */
export type ToOf<R> = [R] extends [
  { readonly [RelationTypeId]: { readonly _To: Types.Covariant<infer To> } },
]
  ? To
  : never

/** The rows a relation holds the reference in: its child rows. Over a union, any member's. */
export type FromOf<R> = [R] extends [
  { readonly [RelationTypeId]: { readonly _From: Types.Covariant<infer From> } },
]
  ? From
  : never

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
export interface ScopedRelation<out To, out From, in EL = unknown> {
  readonly [RelationTypeId]: RelationVariance<To, From>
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
            // The element stands where `row` stood; its positions keep their forms.
            ...(path.forms === undefined ? {} : { forms: path.forms.slice(1) }),
          })
        : path,
    ({ name, gives, reads, run }) =>
      Node.Opaque({
        name,
        gives,
        reads: Option.map(reads, list => list.filter(s => s[0] !== 'row')),
        run: handedAsHeld((env, foreign, evaluate) =>
          run(rebindRow(env, Node.element(env, binder)), foreign, evaluate),
        ),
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
