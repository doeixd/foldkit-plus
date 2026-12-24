/**
 * The Shape fact: what a node can do, read from its shape and its paths'
 * Schemas. Whether it may refuse, hold a NUL or be NaN; the kind of value it
 * gives; whether it stays within ±(2^53−1), gives only integers, or computes
 * over integers alone. Every lowering asks these questions here (SQL, the
 * change planner, the guard readers), so two targets never answer one of them
 * two ways. What a Schema bounds is the fact's other half (`shapeSchema.ts`),
 * which these queries read.
 *
 * Each query may say less than is true (a node that never refuses may be said
 * to), never more. A target's own rules (how SQL screens a NUL, which type
 * Postgres gives a parameter) stay in that target.
 */
import { Option, SchemaAST } from 'effect'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { isSafeNumber } from '../ops/admitted.js'
import { cannotRefuse, isSafeRead, kindOf } from '../ops/kind.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isText } from '../schemaAdmits.js'
import { isOnZero, isRoundingMode } from '../ops/num.js'
import { readerAst } from '../pathSchema.js'
import * as Node from '../node.js'
import { hasNul } from '../portable.js'
import { fact } from './pass.js'
import { exact, integral } from './shapeExact.js'
import {
  elementAstsAt,
  foreignCallArgsWithin,
  operandKind,
  reduceInputWithin,
  type OperandKind,
} from './shapeKind.js'
import {
  lengthsOf,
  maxMagnitude,
  numberShape,
  valuesOf,
  type Length,
  type NumberShape,
  type Values,
} from './shapeSchema.js'

const isSafeNumericFold = (node: Node.Node): boolean =>
  Node.$is('Rows')(node) &&
  Node.RowsOver.$is('Related')(node.over) &&
  ((node.fold.id === 'count' && !Option.exists(node.where, mayRefuse)) ||
    ((node.fold.id === 'min' || node.fold.id === 'max') &&
      !Option.exists(node.where, mayRefuse) &&
      Option.exists(
        node.value,
        value => cannotRefuse(value) && Option.exists(kindOf(value), kind => kind === 'number'),
      )))

/** The members of `ast` that hold a value, each as a read of it gives it (a declared set as its list). */
export const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  membersDroppingChecks(ast).map(readerAst)

const cannotYieldRefusalOrNonFinite = (node: Node.Node): boolean =>
  cannotRefuse(node) || isSafeNumericFold(node)

const isArrayRead = (node: Node.Node): boolean =>
  (Node.$is('Lit')(node) && Array.isArray(node.value)) ||
  (Node.$is('Path')(node) &&
    Option.exists(node.ast, ast => presentReader(ast).every(SchemaAST.isArrays)))

export const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

const isNullOrKind = (node: Node.Node, expected: Node.ValueKind): boolean =>
  isNullLit(node) || Option.exists(kindOf(node), kind => kind === expected)

// A literal safe integer, or a path whose Schema admits only integers. `isSafeRead` alone
// takes a literal `0.5`, which an integer division refuses.
const isIntegerRead = (node: Node.Node): boolean =>
  Node.$is('Lit')(node)
    ? typeof node.value === 'number' && Number.isSafeInteger(node.value)
    : Node.$is('Path')(node) && isSafeRead(node)

const isSafeIntReadOrNull = (node: Node.Node): boolean => isNullLit(node) || isIntegerRead(node)

/** Whether a `num.div` or `num.rem` call has valid literal policy arguments and cannot divide by zero. */
export const integerDivisionSafe = (
  opId: 'num.div' | 'num.rem',
  args: ReadonlyArray<Node.Node>,
): boolean => {
  const [, dNode] = args
  const onZeroNode = opId === 'num.div' ? args[3] : args[2]
  const modeOk = opId === 'num.rem' || (Node.$is('Lit')(args[2]) && isRoundingMode(args[2].value))
  const onZeroOk =
    (opId === 'num.rem' && onZeroNode === undefined) ||
    (Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value))
  const zeroSafe =
    (Node.$is('Lit')(onZeroNode) && onZeroNode.value === 'null') ||
    (Node.$is('Lit')(dNode) &&
      typeof dNode.value === 'number' &&
      Number.isSafeInteger(dNode.value) &&
      dNode.value !== 0)
  return modeOk && onZeroOk && zeroSafe
}

/**
 * Whether evaluating `node` can return a `Refusal` (which SQL represents as `NULL`).
 * Reading a column (`Path`) never refuses itself, and SQL screens NUL/NaN at the
 * operation that refuses them; `null.isNull` and `null.coalesce` refuse only when
 * an operand refuses; `count`, `min`, and `max` over related rows refuse only when
 * their own body can refuse.
 */
export const mayRefuse = (node: Node.Node): boolean => {
  if (cannotRefuse(node)) return false
  return Node.$match(node, {
    Lit: ({ value }) => Node.isRefusal(value),
    Path: () => false,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'null.isNull') return args.length !== 1 || mayRefuse(args[0]!)
      if (op.id === 'null.coalesce') {
        return args.length !== 2 || mayRefuse(args[0]!) || mayRefuse(args[1]!)
      }
      if (op.id === 'bool.not') {
        return args.length !== 1 || mayRefuse(args[0]!) || !isNullOrKind(args[0]!, 'boolean')
      }
      if (op.id === 'bool.and' || op.id === 'bool.or') {
        return (
          args.length !== 2 || args.some(arg => mayRefuse(arg) || !isNullOrKind(arg, 'boolean'))
        )
      }
      if (op.id === 'ord.lt' || op.id === 'ord.lte' || op.id === 'ord.gt' || op.id === 'ord.gte') {
        return (
          args.length !== 2 ||
          args.some(arg => !cannotYieldRefusalOrNonFinite(arg) || !isNullOrKind(arg, 'number'))
        )
      }
      if (op.id === 'eq.is' || op.id === 'eq.equals') {
        return args.length !== 2 || args.some(arg => !cannotYieldRefusalOrNonFinite(arg))
      }
      if (op.id === 'time.overlaps') {
        return args.length !== 4 || args.some(arg => !isSafeIntReadOrNull(arg))
      }
      if (
        op.id === 'str.endsWith' ||
        op.id === 'str.upperAscii' ||
        op.id === 'str.concat' ||
        op.id === 'str.startsWith' ||
        op.id === 'str.contains' ||
        op.id === 'str.lowerAscii' ||
        op.id === 'str.trim' ||
        op.id === 'str.len' ||
        op.id === 'str.lt' ||
        op.id === 'str.lte' ||
        op.id === 'str.gt' ||
        op.id === 'str.gte'
      ) {
        return args.some(arg => !cannotRefuse(arg) || !isNullOrKind(arg, 'text'))
      }
      if (op.id === 'arr.count' || op.id === 'arr.isEmpty') {
        return args.length !== 1 || !isArrayRead(args[0]!)
      }
      if (op.id === 'num.div' || op.id === 'num.rem') {
        const [nNode, dNode] = args
        return !(
          integerDivisionSafe(op.id, args) &&
          nNode !== undefined &&
          dNode !== undefined &&
          isIntegerRead(nNode) &&
          isIntegerRead(dNode)
        )
      }
      return true
    },
    If: ({ cond, then, otherwise }) =>
      mayRefuse(cond) || !isNullOrKind(cond, 'boolean') || mayRefuse(then) || mayRefuse(otherwise),
    Match: ({ on, cases, otherwise }) => {
      if (!cannotRefuse(on)) return true
      if (cases.some(([, arm]) => mayRefuse(arm))) return true
      if (Option.isSome(otherwise)) return mayRefuse(otherwise.value)
      const labels = new Set(cases.map(([label]) => Node.wellFormed(label)))
      if (Node.$is('Lit')(on)) {
        return !(
          on.value === null ||
          on.value === undefined ||
          (typeof on.value === 'string' && labels.has(Node.wellFormed(on.value)))
        )
      }
      return !(
        Node.$is('Path')(on) &&
        Option.exists(on.ast, ast =>
          membersDroppingChecks(ast).every(
            member =>
              SchemaAST.isLiteral(member) &&
              typeof member.literal === 'string' &&
              labels.has(Node.wellFormed(member.literal)),
          ),
        )
      )
    },
    Opaque: () => true,
    Rows: rows => {
      if (!Node.RowsOver.$is('Related')(rows.over)) return true
      if (rows.fold.id === 'any' || rows.fold.id === 'every' || rows.fold.id === 'count') {
        return Option.exists(rows.where, mayRefuse)
      }
      if (rows.fold.id === 'min' || rows.fold.id === 'max') {
        return (
          Option.exists(rows.where, mayRefuse) ||
          !Option.exists(
            rows.value,
            value => cannotRefuse(value) && Option.exists(kindOf(value), kind => kind === 'number'),
          )
        )
      }
      return true
    },
  })
}

export const arithmeticOperators: ReadonlyMap<string, '+' | '-' | '*'> = new Map([
  ['num.add', '+'],
  ['num.sub', '-'],
  ['num.mul', '*'],
  ['time.addDays', '+'],
  ['time.daysBetween', '-'],
])

/**
 * Whether `node` is already proven within ±(2^53−1) (or null): a literal
 * that is not a number or is one within them, a safe-integer path
 * (`Schema.Int`, `Money`, `Decimal`), a bounded numeric path, or an
 * already-clamped arithmetic call.
 */
export const isSafeBounded = (node: Node.Node): boolean =>
  (Node.$is('Lit')(node) && (typeof node.value !== 'number' || isSafeNumber(node.value))) ||
  isSafeRead(node) ||
  (Node.$is('Path')(node) &&
    Option.exists(node.ast, ast =>
      Option.exists(maxMagnitude(ast), bound => bound <= Number.MAX_SAFE_INTEGER),
    )) ||
  (Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'num.mulScaled' ||
      node.op.id === 'num.neg' ||
      (arithmeticOperators.has(node.op.id) && !node.args.every(Node.$is('Lit')))))

/** Whether a value of `ast` can be text holding a NUL: template literals and string enums included. */
export const astMayHoldNul = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).some(
    member =>
      (SchemaAST.isString(member) && !isText(member)) ||
      (SchemaAST.isTemplateLiteral(member) && member.parts.some(astMayHoldNul)) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'string' &&
        hasNul(member.literal)) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => typeof value === 'string' && hasNul(value))),
  )

/** Whether a value of `ast` can be NaN or an infinity: number literals and enums included. */
export const astMayBeNaN = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).some(
    member =>
      (SchemaAST.isNumber(member) && !isFiniteNumber(member)) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'number' &&
        !Number.isFinite(member.literal)) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => typeof value === 'number' && !Number.isFinite(value))),
  )

const astProvenNoNul = (ast: SchemaAST.AST): boolean => {
  const members = membersDroppingChecks(ast)
  return (
    members.length > 0 &&
    members.every(
      member =>
        isText(member) ||
        (SchemaAST.isLiteral(member) &&
          typeof member.literal === 'string' &&
          !hasNul(member.literal)) ||
        (SchemaAST.isEnum(member) &&
          member.enums.length > 0 &&
          member.enums.every(([, value]) => typeof value === 'string' && !hasNul(value))),
    )
  )
}

const astProvenFinite = (ast: SchemaAST.AST): boolean => {
  const members = membersDroppingChecks(ast)
  return (
    members.length > 0 &&
    members.every(
      member =>
        isFiniteNumber(member) ||
        (SchemaAST.isLiteral(member) &&
          typeof member.literal === 'number' &&
          Number.isFinite(member.literal)) ||
        (SchemaAST.isEnum(member) &&
          member.enums.length > 0 &&
          member.enums.every(([, value]) => typeof value === 'number' && Number.isFinite(value))),
    )
  )
}

const foreignMayHoldNul = (op: Node.ForeignOp, args: ReadonlyArray<Node.Node>): boolean =>
  op.returns === 'text' &&
  (op.result === undefined ||
    !astProvenNoNul(op.result.ast) ||
    !foreignCallArgsWithin(op, args) ||
    args.some(mayHoldNul))

const foreignMayBeNaN = (op: Node.ForeignOp, args: ReadonlyArray<Node.Node>): boolean =>
  op.returns === 'number' &&
  (op.result === undefined ||
    !astProvenFinite(op.result.ast) ||
    !foreignCallArgsWithin(op, args) ||
    args.some(mayBeNaN))

const atElementMay = (
  args: ReadonlyArray<Node.Node>,
  litCheck: (value: unknown) => boolean,
  astCheck: (ast: SchemaAST.AST) => boolean,
): boolean => {
  const [list, index] = args
  if (list === undefined || index === undefined) return true
  if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
    const values: ReadonlyArray<unknown> = list.value
    const at =
      Node.$is('Lit')(index) && Number.isSafeInteger(index.value) ? Number(index.value) : undefined
    return at === undefined ? values.some(litCheck) : litCheck(values[at])
  }
  return Option.match(elementAstsAt(list, index), {
    onNone: () => true,
    onSome: asts => asts.some(astCheck),
  })
}

/** Whether `node` can evaluate to text holding a NUL character on SQLite. */
export const mayHoldNul = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'string' && hasNul(value),
    Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayHoldNul }),
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? foreignMayHoldNul(op, args)
        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'string' && hasNul(v), astMayHoldNul)
          : op.returns === 'operand' && args.some(mayHoldNul),
    If: ({ then, otherwise }) => mayHoldNul(then) || mayHoldNul(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayHoldNul(branch)) || Option.exists(otherwise, mayHoldNul),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value, op }) =>
      ((fold === 'min' || fold === 'max' || fold === 'the') && Option.exists(value, mayHoldNul)) ||
      (fold === 'reduce' &&
        op !== undefined &&
        op.returns === 'text' &&
        (op.result === undefined ||
          !astProvenNoNul(op.result.ast) ||
          !reduceInputWithin(op, value) ||
          Option.exists(value, mayHoldNul))),
  })

/** Whether `node` can evaluate to NaN or an infinity, which Postgres can turn into NaN. */
export const mayBeNaN = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'number' && !Number.isFinite(value),
    Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayBeNaN }),
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? foreignMayBeNaN(op, args)
        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'number' && !Number.isFinite(v), astMayBeNaN)
          : op.returns === 'operand' && args.some(mayBeNaN),
    If: ({ then, otherwise }) => mayBeNaN(then) || mayBeNaN(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayBeNaN(branch)) || Option.exists(otherwise, mayBeNaN),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value, op }) =>
      ((fold === 'sum' || fold === 'min' || fold === 'max' || fold === 'the') &&
        Option.exists(value, mayBeNaN)) ||
      (fold === 'reduce' &&
        op !== undefined &&
        op.returns === 'number' &&
        (op.result === undefined ||
          !astProvenFinite(op.result.ast) ||
          !reduceInputWithin(op, value) ||
          Option.exists(value, mayBeNaN))),
  })

// The fact ------------------------------------------------------------------

/** The questions the Shape fact answers of any node of an expression. */
export interface NodeShape {
  readonly mayRefuse: (node: Node.Node) => boolean
  readonly mayHoldNul: (node: Node.Node) => boolean
  readonly mayBeNaN: (node: Node.Node) => boolean
  readonly operandKind: (node: Node.Node) => OperandKind
  /** It gives null or a number within ±(2^53−1). */
  readonly isSafeBounded: (node: Node.Node) => boolean
  /** It gives null, a refusal or a safe integer. */
  readonly isIntegerOrNull: (node: Node.Node) => boolean
  /** It is `exactDomain` and gives only integers or null: what a linear form reads. */
  readonly linearIntegral: (node: Node.Node) => boolean
  /** It computes over integers only, so no rounding changes its answer. */
  readonly exactDomain: (node: Node.Node) => boolean
}

const memo = <A>(query: (node: Node.Node) => A): ((node: Node.Node) => A) => {
  const known = new WeakMap<Node.Node, { readonly answer: A }>()
  return node => {
    const found = known.get(node)
    if (found !== undefined) return found.answer
    const answer = query(node)
    known.set(node, { answer })
    return answer
  }
}

/**
 * The Shape fact of an expression: each query answered once per node of it.
 * The queries are the same functions SQL and the change planner call, so a
 * pipeline and a direct caller cannot disagree.
 */
export const shapeOfExpr = fact<Node.Node, NodeShape>({
  id: 'shape',
  version: 3,
  of: () => ({
    mayRefuse: memo(mayRefuse),
    mayHoldNul: memo(mayHoldNul),
    mayBeNaN: memo(mayBeNaN),
    operandKind: memo(operandKind),
    isSafeBounded: memo(isSafeBounded),
    isIntegerOrNull: memo(isAlwaysInteger),
    linearIntegral: memo(integral),
    exactDomain: memo(exact),
  }),
})

/** The most values the Schema half lists before it answers `OverCap`. */
export const VALUES_CAP = 64

/** What a Schema bounds (`shapeSchema.ts`): its numbers, its lengths and its values. */
interface SchemaShape {
  readonly number: Option.Option<NumberShape>
  readonly lengths: ReadonlyArray<Length>
  readonly values: Values
}

/** The Shape fact of a Schema, for a definition that is one (`Sql.toCheck`'s). */
export const shapeOfSchema = fact<SchemaAST.AST, SchemaShape>({
  id: 'shape/schema',
  version: 1,
  of: ast => ({
    number: numberShape(ast),
    lengths: lengthsOf(ast),
    values: valuesOf(ast, VALUES_CAP),
  }),
})
