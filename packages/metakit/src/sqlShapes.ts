/**
 * SQL's own readings of a node's shape: guard forms SQL lowers specially, and
 * how it compares a list's elements. What a node may do in general (refuse,
 * hold a NUL, be NaN, its kind) is the Shape fact's (`passes/shape.ts`).
 */
import { Option, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import { isIntegerOperand } from './ops/integerTerm.js'
import { cannotRefuse } from './ops/kind.js'
import { astMayBeNaN, astMayHoldNul, mayRefuse, presentReader } from './passes/shape.js'
import {
  astOperandKind,
  joinKinds,
  ofValue,
  operandKind,
  type OperandKind,
} from './passes/shapeKind.js'
import * as Node from './node.js'

export const isLitBool = (node: Node.Node, expected: boolean): boolean =>
  Node.$is('Lit')(node) && node.value === expected

const samePath = (left: Node.PathNode, right: Node.PathNode): boolean =>
  left.segments.length === right.segments.length &&
  left.segments.every((seg, index) => seg === right.segments[index])

/**
 * Whether `node` is guaranteed to evaluate to `null` (never a `Refusal`) whenever
 * `target` is `null`: used to allow `Opt.isNone(p) || rule(p)` nullable Schema
 * guards, where `isNull(p)` is true only when `rule(p)` is null and false whenever
 * `rule(p)` could refuse.
 */
const nullWhenPathNull = (node: Node.Node, target: Node.PathNode): boolean => {
  if (Node.$is('Path')(node)) return samePath(node, target)
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.nulls !== 'strict') {
    return false
  }
  const op = node.op
  const hasNullArg = node.args.some(arg => nullWhenPathNull(arg, target))
  if (!hasNullArg) return false
  return node.args.every(
    arg =>
      nullWhenPathNull(arg, target) ||
      (!mayRefuse(arg) && (op.refuses === undefined || cannotRefuse(arg))),
  )
}

/** Whether `left` is `Opt.isNone(p)` for a `Path` `p` such that `right` is null whenever `p` is null. */
export const isNullGuardDisjunction = (left: Node.Node, right: Node.Node): boolean => {
  if (
    !Node.$is('Call')(left) ||
    Node.isForeign(left.op) ||
    left.op.id !== 'null.isNull' ||
    left.args.length !== 1 ||
    !Node.$is('Path')(left.args[0]!)
  ) {
    return false
  }
  return nullWhenPathNull(right, left.args[0]!)
}

/** Peel nested contract guards to reach the innermost guarded body. */
export const unwrapGuardBody = (node: Node.Node): Node.Node => {
  let current = node
  for (;;) {
    const guard = guardOf(current)
    if (Option.isNone(guard)) return current
    current = guard.value.body
  }
}

/** Recognise `allowNull(target, cond)` (`If(isNull(target), true, cond)`). */
export const matchAllowNull = (
  node: Node.Node,
): Option.Option<{ readonly target: Node.Node; readonly cond: Node.Node }> => {
  if (!Node.$is('If')(node) || !isLitBool(node.then, true)) return Option.none()
  const test = node.cond
  if (
    !Node.$is('Call')(test) ||
    Node.isForeign(test.op) ||
    test.op.id !== 'null.isNull' ||
    test.args.length !== 1
  ) {
    return Option.none()
  }
  return Option.some({ target: test.args[0]!, cond: node.otherwise })
}

export const integerArithmetic = (args: ReadonlyArray<Node.Node>): boolean =>
  !args.every(Node.$is('Lit')) && args.every(isIntegerOperand)

/** The kind of the elements of a list operand: a literal list or a column whose Schema is an array. */
export const elementKind = (node: Node.Node): OperandKind => {
  if (Node.$is('Lit')(node)) {
    return Array.isArray(node.value) ? joinKinds(node.value.map(ofValue)) : 'unknown'
  }
  if (!Node.$is('Path')(node) || Option.isNone(node.ast)) return 'unknown'
  const members = presentReader(node.ast.value)
  if (!members.every(SchemaAST.isArrays)) return 'unknown'
  return joinKinds(
    members
      .flatMap(member => [...member.elements, ...member.rest])
      .map(element => astOperandKind(element)),
  )
}

/**
 * What an element of a list column may hold that `arr.has` refuses: text with
 * a NUL (SQLite stores one) and a number that is not finite. A literal list
 * holds neither (`literal` refuses both), and a list of any other node has no
 * `elementKind`, so `arr.has` refuses it before asking.
 */
export const elementHazards = (
  node: Node.Node,
): { readonly nul: boolean; readonly nonFinite: boolean } => {
  const elements =
    Node.$is('Path')(node) && Option.isSome(node.ast)
      ? presentReader(node.ast.value)
          .filter(SchemaAST.isArrays)
          .flatMap(member => [...member.elements, ...member.rest])
      : []
  return {
    nul: elements.some(astMayHoldNul),
    nonFinite: elements.some(astMayBeNaN),
  }
}

/** Whether `node` is a column whose Schema is a list whose elements are lists. */
export const holdsLists = (node: Node.Node): boolean =>
  Node.$is('Path')(node) &&
  Option.exists(node.ast, ast =>
    presentReader(ast)
      .filter(SchemaAST.isArrays)
      .some(member =>
        [...member.elements, ...member.rest].some(element =>
          presentReader(element).some(SchemaAST.isArrays),
        ),
      ),
  )

type NeedleKind = Node.ValueKind | 'unknown'

/**
 * The kind SQL compares `node` as, read as `operandKind` reads it: a literal
 * union of text is text, which SQLite must pin to `BINARY` against a column's
 * declared collation, and `null.coalesce` of booleans is a boolean, which
 * SQLite holds as 0 or 1.
 */
export const needleKind = (node: Node.Node): NeedleKind => {
  const kind = operandKind(node)
  return kind === 'null' ? 'unknown' : kind
}
