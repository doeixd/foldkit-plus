/** Which terms are integers whatever the row holds. */
import { Option, type SchemaAST } from 'effect'
import * as Node from '../node.js'
import { numberShape } from '../passes/shapeSchema.js'

const isIntAst = (ast: SchemaAST.AST): boolean =>
  Option.exists(numberShape(ast), shape => shape.integer)

const INTEGER_OP_IDS: ReadonlyArray<Node.CoreOpId> = [
  'num.add',
  'num.sub',
  'num.mul',
  'num.neg',
  'num.mulScaled',
  'time.addDays',
  'time.addMonths',
  'time.daysBetween',
  'time.startOfMonth',
  'null.coalesce',
]
const integerOps: ReadonlySet<string> = new Set(INTEGER_OP_IDS) // state: a fixed set read once, never written; a second copy builds the same one

/** Each operand an integer term or literal, one at least a term; asks each operand once, or a nested chain doubles per level. */
const termsAndLiterals = (operands: ReadonlyArray<Node.Node>): boolean => {
  let term = false
  for (const operand of operands) {
    if (isIntegerTerm(operand)) term = true
    else if (!isIntegerLiteral(operand)) return false
  }
  return term
}

const integerTerms = new WeakMap<Node.Node, boolean>() // state: each node's answer, a pure function of a node that never changes; asked at every level of a chain, it walks each node once

/** Whether `node` reads the row and yields a safe integer, null, or a refusal under its path Schemas. */
export const isIntegerTerm = (node: Node.Node): boolean => {
  const known = integerTerms.get(node)
  if (known !== undefined) return known
  const answer = integerTermOf(node)
  integerTerms.set(node, answer)
  return answer
}

const integerTermOf = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) => Option.isSome(ast) && isIntAst(ast.value),
    Call: ({ op, args }) =>
      op.id === 'str.len' ||
      op.id === 'arr.count' ||
      ((op.id === 'num.div' || op.id === 'num.rem') && termsAndLiterals(args.slice(0, 2))) ||
      (integerOps.has(op.id) && termsAndLiterals(args)),
    If: ({ then, otherwise }) => isIntegerTerm(then) && isIntegerTerm(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, branch]) => isIntegerTerm(branch)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isIntegerTerm }),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value }) =>
      fold === 'count' ||
      fold === 'countDistinct' ||
      ((fold === 'sum' || fold === 'min' || fold === 'max') &&
        Option.exists(value, each => isIntegerTerm(each) || isIntegerLiteral(each))),
  })

export const isIntegerLiteral = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && typeof node.value === 'number' && Number.isSafeInteger(node.value)

/**
 * An operand of integer arithmetic in SQL: an integer term, an integer literal, or a
 * constant integer expression such as `neg(4000)`, which is no term (it reads no
 * row) but is as much an integer as the literal it negates. A null literal is none.
 * `isIntegerTerm` stays as it was: the guard readers take a term as an integer
 * without asking, and the checker's counts move with what they ask.
 */
export const isIntegerOperand = (node: Node.Node): boolean =>
  isIntegerTerm(node) || isIntegerLiteral(node) || (!Node.$is('Lit')(node) && isAlwaysInteger(node))

/**
 * Whether `node` always evaluates to a safe integer, null, or a refusal, including
 * constant integer expressions (`9000 + 9000`) and conditional branches mixing
 * integer terms with integer literals. Used to discharge `effect/schema/isInt`
 * during derived-operation expansion without relaxing `isIntegerTerm` for SQL.
 */
export const isAlwaysInteger = (node: Node.Node): boolean => {
  const memo = new Map<Node.Node, boolean>()
  const visit = (at: Node.Node): boolean => {
    const known = memo.get(at)
    if (known !== undefined) return known
    const result = Node.$match(at, {
      Lit: literal => literal.value === null || isIntegerLiteral(literal),
      Path: ({ ast }) => Option.isSome(ast) && isIntAst(ast.value),
      Call: ({ op, args }) =>
        op.id === 'str.len' ||
        op.id === 'arr.count' ||
        ((op.id === 'num.div' || op.id === 'num.rem') && args.slice(0, 2).every(visit)) ||
        (integerOps.has(op.id) && args.every(visit)),
      If: ({ then, otherwise }) => visit(then) && visit(otherwise),
      Match: ({ cases, otherwise }) =>
        cases.every(([, branch]) => visit(branch)) &&
        Option.match(otherwise, { onNone: () => true, onSome: visit }),
      Opaque: () => false,
      Rows: ({ fold: { id: fold }, value }) =>
        fold === 'count' ||
        fold === 'countDistinct' ||
        ((fold === 'sum' || fold === 'min' || fold === 'max') && Option.exists(value, visit)),
    })
    memo.set(at, result)
    return result
  }
  return visit(node)
}

export const isFraction = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value)
