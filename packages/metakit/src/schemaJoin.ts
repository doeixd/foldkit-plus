/**
 * The Schema of a value one of two branches gives: the union of the
 * branches' Schemas, never one branch's, so no reader takes a fact one branch
 * alone vouches for, and never decided by object identity. A write's plan of
 * the union holds only where the branches' plans agree (`writeHoldsOf.ts`).
 */
import { Option, SchemaAST } from 'effect'
import * as Node from './node.js'

/**
 * `left` where the branches are one Schema object, else their union, built by
 * Effect's constructor. `context` is its key context (a record field's
 * optionality), where it is one.
 */
export const unionAst = (
  left: SchemaAST.AST,
  right: SchemaAST.AST,
  context?: SchemaAST.Context,
): SchemaAST.AST =>
  left === right
    ? left
    : new SchemaAST.Union([left, right], undefined, undefined, undefined, undefined, context)

/**
 * The Schema `read` gives a value one of two branches gives: the union of
 * both, or one branch's where the other is a null literal, which holds
 * nothing; none where either is unknown.
 */
export const joinBranches = (
  read: (node: Node.Node) => Option.Option<SchemaAST.AST>,
  leftNode: Node.Node,
  rightNode: Node.Node,
): Option.Option<SchemaAST.AST> => {
  const left = read(leftNode)
  const right = read(rightNode)
  if (Option.isNone(left)) return isNull(leftNode) ? right : left
  if (Option.isNone(right)) return isNull(rightNode) ? left : right
  return Option.some(unionAst(left.value, right.value))
}

const isNull = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === null
