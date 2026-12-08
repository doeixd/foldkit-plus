/**
 * Integer terms as linear forms: `a - x + b + x` and `a + b` are both
 * `1·a + 1·b + 0`, so a transfer between two fields leaves their total as it
 * was. A form is evidence a reader recomputes; it says nothing of a term
 * whose intermediate may leave the safe range, which the caller proves apart.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { isIntCheck } from './intCheck.js'
import * as Node from './node.js'
import * as Path from './path.js'

/** `constant + Σ coefficient · read`, each read an environment path, ordered by its text. */
export interface LinearForm {
  readonly constant: number
  readonly terms: ReadonlyArray<readonly [read: ReadonlyArray<string>, coefficient: number]>
}

const join = (
  a: Map<string, readonly [ReadonlyArray<string>, number]>,
  b: Map<string, readonly [ReadonlyArray<string>, number]>,
  scale: number,
) => {
  const out = new Map(a)
  for (const [key, [read, coefficient]] of b) {
    const sum = (out.get(key)?.[1] ?? 0) + scale * coefficient
    if (!Number.isSafeInteger(sum)) return undefined
    if (sum === 0) out.delete(key)
    else out.set(key, [read, sum])
  }
  return out
}

interface Open {
  readonly constant: number
  readonly terms: Map<string, readonly [ReadonlyArray<string>, number]>
}

const scaled = (form: Open, by: number): Open | undefined => {
  const constant = form.constant * by
  const terms = join(new Map(), form.terms, by)
  return Number.isSafeInteger(constant) && terms !== undefined ? { constant, terms } : undefined
}

const added = (a: Open, b: Open, sign: 1 | -1): Open | undefined => {
  const constant = a.constant + sign * b.constant
  const terms = join(a.terms, b.terms, sign)
  return Number.isSafeInteger(constant) && terms !== undefined ? { constant, terms } : undefined
}

const formOf = (node: Node.Node): Open | undefined => {
  if (Node.$is('Lit')(node))
    return typeof node.value === 'number' && Number.isSafeInteger(node.value)
      ? { constant: node.value === 0 ? 0 : node.value, terms: new Map() }
      : undefined
  if (Node.$is('Path')(node))
    return node.bound === undefined
      ? {
          constant: 0,
          terms: new Map([[JSON.stringify(node.segments), [node.segments, 1] as const]]),
        }
      : undefined
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return undefined
  const [left, right] = node.args.map(formOf)
  switch (node.op.id) {
    case 'num.add':
      return left && right && added(left, right, 1)
    case 'num.sub':
      return left && right && added(left, right, -1)
    case 'num.neg':
      return left && scaled(left, -1)
    case 'num.mul':
      // Linear only where one side is a constant.
      if (left !== undefined && left.terms.size === 0 && right !== undefined)
        return scaled(right, left.constant)
      if (right !== undefined && right.terms.size === 0 && left !== undefined)
        return scaled(left, right.constant)
      return undefined
    default:
      return undefined
  }
}

/** The linear form of an integer term over the environment's paths, or none where it is not one. */
export const linearForm = (node: Node.Node): Option.Option<LinearForm> =>
  Option.map(Option.fromUndefinedOr(formOf(node)), ({ constant, terms }) => ({
    constant,
    terms: Array.from(terms.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, term]) => term),
  }))

/** Whether two forms are one: the same constant and the same coefficient for each read. */
export const sameForm = (a: LinearForm, b: LinearForm): boolean =>
  a.constant === b.constant &&
  a.terms.length === b.terms.length &&
  a.terms.every(
    ([read, coefficient], at) =>
      coefficient === b.terms[at]![1] && Path.format(read) === Path.format(b.terms[at]![0]),
  )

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
  // An `Int` check holds of every value the Schema admits.
  if (SchemaAST.isNumber(ast))
    return { integers: (ast.checks ?? []).some(isIntCheck), numbers: true }
  if (SchemaAST.isLiteral(ast))
    return typeof ast.literal === 'number'
      ? { integers: Number.isInteger(ast.literal), numbers: true }
      : noNumber
  if (SchemaAST.isEnum(ast))
    return both(
      ast.enums.map(([, value]) =>
        typeof value === 'number' ? { integers: Number.isInteger(value), numbers: true } : noNumber,
      ),
    )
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
      return typeof node.value !== 'number' || Number.isInteger(node.value)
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
      return typeof node.value === 'number' && Number.isInteger(node.value)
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
