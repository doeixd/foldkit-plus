/**
 * Which terms are integers whatever the row holds, and where a fraction meets
 * one: what SQL lowering refuses (Postgres types a parameter by the column it
 * meets, so `"n" + $1` with 0.5 is an error there and a number in SQLite), and
 * what a reader that must refuse as SQL does asks first.
 */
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

const isFractionLit = (node: Node.Node): boolean => Node.$is('Lit')(node) && isFraction(node.value)

/** A list of candidates holding a fraction, beside a needle that is an integer term. */
const fractionCandidate = (node: Node.Call): boolean =>
  (node.op.id === 'eq.in' || node.op.id === 'eq.among') &&
  isIntegerTerm(node.args[0]!) &&
  Node.$is('Lit')(node.args[1]!) &&
  Array.isArray(node.args[1].value) &&
  node.args[1].value.some(isFraction)

/**
 * Whether a call in `node` has a fraction literal beside an integer term, as
 * an operand or among its candidates: the expression SQL lowering refuses.
 */
export const fractionBesideInteger = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Call: call =>
      (call.args.some(isIntegerTerm) && call.args.some(isFractionLit)) ||
      fractionCandidate(call) ||
      call.args.some(fractionBesideInteger),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(fractionBesideInteger),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)].some(
        fractionBesideInteger,
      ),
    Rows: ({ where, value, set }) =>
      [...Option.toArray(where), ...Option.toArray(value), ...set.map(([, each]) => each)].some(
        fractionBesideInteger,
      ),
  })
