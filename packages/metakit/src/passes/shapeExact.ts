/**
 * Part of the Shape fact: whether a node computes over integers only
 * (`exact`), and whether it also gives only integers (`integral`), the one
 * domain the change planner's arithmetic rules and its decider are asked
 * about. A path's integrality is the Schema half's (`shapeSchema.ts`).
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import * as Node from '../node.js'
import { numberShape } from './shapeSchema.js'

/**
 * What a Schema admits, by positive evidence: whether every number it admits
 * is an integer (`integers`), and whether every value it admits is a number
 * (`numbers`). A Schema says nothing it does not show: `Unknown`, `Any`, a
 * declaration and an object keyword admit anything, so neither holds.
 */
interface Admits {
  readonly integers: boolean
  readonly numbers: boolean
}

const nothing: Admits = { integers: false, numbers: false }
const noNumber: Admits = { integers: true, numbers: false }

const both = (members: ReadonlyArray<Admits>): Admits => ({
  integers: members.every(member => member.integers),
  numbers: members.length > 0 && members.every(member => member.numbers),
})

/**
 * What `ast` admits where it holds a value, read through unions, suspends,
 * records and arrays; a null or absence (`absenceOf`) holds no number. A
 * cycle adds nothing it has not shown already.
 */
const admitsOf = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): Admits =>
  both(absenceOf(ast).present.map(member => admitsMember(member, seen)))

const admitsMember = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): Admits => {
  if (seen.has(ast)) return { integers: true, numbers: true }
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) return admitsOf(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return both(ast.types.map(member => admitsOf(member, seen)))
  // A number, a number literal or an enum of numbers: the Schema half says whether each is an integer.
  const numbers = numberShape(ast)
  if (Option.isSome(numbers)) return { integers: numbers.value.integer, numbers: true }
  if (SchemaAST.isNumber(ast) || SchemaAST.isLiteral(ast)) return noNumber
  // An enum of text and numbers holds a value that is no number.
  if (SchemaAST.isEnum(ast))
    return {
      integers: ast.enums.every(
        ([, value]) => typeof value !== 'number' || Number.isSafeInteger(value),
      ),
      numbers: false,
    }
  if (SchemaAST.isObjects(ast))
    return {
      integers: [...ast.propertySignatures, ...ast.indexSignatures].every(
        ({ type }) => admitsOf(type, seen).integers,
      ),
      numbers: false,
    }
  if (SchemaAST.isArrays(ast))
    return {
      integers: [...ast.elements, ...ast.rest].every(member => admitsOf(member, seen).integers),
      numbers: false,
    }
  if (
    SchemaAST.isString(ast) ||
    SchemaAST.isBoolean(ast) ||
    SchemaAST.isTemplateLiteral(ast) ||
    SchemaAST.isBigInt(ast) ||
    SchemaAST.isSymbol(ast) ||
    SchemaAST.isUniqueSymbol(ast) ||
    SchemaAST.isVoid(ast) ||
    SchemaAST.isNever(ast)
  )
    return noNumber
  return nothing
}

/** What a read of a path whose Schema is `ast` gives: its value, or null where it holds none. */
const readOf = (ast: Option.Option<SchemaAST.AST>): Admits =>
  Option.match(ast, {
    onNone: () => nothing,
    onSome: read => admitsOf(read, new Set()),
  })

const integralOps = new Set<string>(['num.add', 'num.sub', 'num.mul', 'num.neg'])

/** Operations that give an integer, a truth value or one of their operands from integers. */
const exactOps = new Set<string>([
  ...integralOps,
  'num.rem',
  'num.abs',
  'ord.lt',
  'ord.lte',
  'ord.gt',
  'ord.gte',
  'eq.is',
  'bool.and',
  'bool.or',
  'bool.not',
])

/**
 * Whether `node` computes over integers only, the one domain the plan's
 * arithmetic rules and its decider are asked about: every number it reads is
 * an integer by its path's Schema (an `Int` check, or integer literals), and
 * each operation keeps the answer exact. A Schema that shows nothing (`Unknown`,
 * `Any`, a declaration) or admits a fraction (`Schema.Literals([0.1, 0.2])`)
 * is not exact: a decider reading finite reals as reals would read
 * `(a - x) + (b + x)` as `a + b`, which rounding breaks.
 */
export const exact = (node: Node.Node): boolean => {
  // A switch over every node kind, not `Node.$match`, which costs microseconds a call
  // and runs here on every term and guard conjunct a plan checks.
  switch (node._tag) {
    case 'Lit':
      return typeof node.value !== 'number' || Number.isSafeInteger(node.value)
    case 'Path':
      return readOf(node.ast).integers
    case 'Call':
      return !Node.isForeign(node.op) && exactOps.has(node.op.id) && node.args.every(exact)
    case 'If':
      return exact(node.cond) && exact(node.then) && exact(node.otherwise)
    case 'Match':
      return (
        exact(node.on) &&
        node.cases.every(([, arm]) => exact(arm)) &&
        (Option.isNone(node.otherwise) || exact(node.otherwise.value))
      )
    case 'Opaque':
    case 'Rows':
      return false
  }
}

/**
 * Whether `node` is `exact` and every value it gives is an integer (or null):
 * integer literals, paths whose Schema admits only integers, and sums,
 * differences, products and negations of them, through either arm of a
 * condition. What the linear forms, a shift and a sum over rows read.
 */
export const integral = (node: Node.Node): boolean => {
  switch (node._tag) {
    case 'Lit':
      return typeof node.value === 'number' && Number.isSafeInteger(node.value)
    case 'Path': {
      const read = readOf(node.ast)
      return read.integers && read.numbers
    }
    case 'Call':
      return !Node.isForeign(node.op) && integralOps.has(node.op.id) && node.args.every(integral)
    case 'If':
      return integral(node.then) && integral(node.otherwise)
    case 'Match':
      return (
        node.cases.every(([, arm]) => integral(arm)) &&
        (Option.isNone(node.otherwise) || integral(node.otherwise.value))
      )
    case 'Opaque':
    case 'Rows':
      return false
  }
}
