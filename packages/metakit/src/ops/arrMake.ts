/**
 * A list built from terms, one per position: `Arr.make(Board, [a, b, c])`,
 * the terms appended in order to the empty list. No operator of its own,
 * since no reader loses a fact by the chain: a reader sees the `arr.append`
 * chain `For.tuple` also builds.
 */
import { SchemaAST, type Schema } from 'effect'
import { DEFAULT_LIMITS } from '../artifactLimits.js'
import * as Node from '../node.js'
import { positionOf } from '../listElement.js'
import type { Expr, Read } from '../path.js'
import { appendOp } from './arrOps.js'
import { madeBeside } from './madeBeside.js'
import { wrapNode, type EnvOfEach, type ExprInput } from './core.js'

/**
 * `nodes` appended in order to the empty list. A chain of appends is one
 * deeper per position, and the codec holds a term to its depth, so `name`
 * (what is building it) throws past the positions a term can collect.
 */
export const appendChain = (nodes: ReadonlyArray<Node.Node>, name: string): Node.Node => {
  if (nodes.length >= DEFAULT_LIMITS.maxDepth) {
    throw new Error(
      `[metakit] ${name} has ${nodes.length} positions, past the ${DEFAULT_LIMITS.maxDepth - 1} a term ${DEFAULT_LIMITS.maxDepth} deep can collect`,
    )
  }
  return nodes.reduce<Node.Node>(
    (list, node) => Node.Call({ op: appendOp, args: [list, node] }),
    Node.Lit({ value: [] }),
  )
}

/** A term or a value for each position of the list or tuple `T`, as a read of the position gives it. */
export type ItemsFor<T> =
  T extends ReadonlyArray<unknown>
    ? { readonly [K in keyof T]: ExprInput<never, Read<T[K]>> }
    : never

/**
 * The list or tuple of `schema` whose positions are `items`, in order: each a
 * term or a value of its position's type. A tuple takes exactly its
 * positions, a list any number of elements, a tuple with a rest its positions
 * and then any number. Throws where `schema` is not a list or tuple (one that
 * may be null among them: the list built is not) or where the count of
 * `items` does not fit it.
 */
export const make = <
  S extends Schema.Top & { readonly Type: ReadonlyArray<unknown> },
  const Items extends ItemsFor<S['Type']>,
>(
  schema: S,
  items: Items,
): Expr<EnvOfEach<Items[number]>, Read<S['Type']>> => {
  const ast = schema.ast
  if (!SchemaAST.isArrays(ast)) {
    throw new Error(
      '[metakit] Arr.make: expected the Schema of a list or a tuple (Schema.Array, Schema.Tuple), not one that may be null',
    )
  }
  const fixed = ast.elements.length
  if (items.length < fixed || (ast.rest.length === 0 && items.length > fixed)) {
    throw new Error(
      `[metakit] Arr.make: ${items.length} items given for a tuple of ${fixed} positions${ast.rest.length === 0 ? '' : ' and a rest'}`,
    )
  }
  const given: ReadonlyArray<ExprInput<never, unknown>> = items
  return wrapNode(
    appendChain(
      given.map((item, index) =>
        madeBeside(positionOf(ast, items.length, index), item, 'Arr.make'),
      ),
      'Arr.make',
    ),
  )
}
