/** What a node can do, read from its shape: whether it can refuse, hold NUL, or be NaN. */
import { Option, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import { isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import {
  cannotRefuse,
  isFiniteNumber,
  isSafeRead,
  isText,
  kindOf,
  maxAbsOfAst,
  present,
} from './ops/kind.js'
import { isRoundingMode } from './ops/num.js'
import * as Node from './node.js'
import * as Path from './path.js'
import { literal } from './sqlPieces.js'

export const isLitBool = (node: Node.Node, expected: boolean): boolean =>
  Node.$is('Lit')(node) && node.value === expected

const samePath = (left: Node.PathNode, right: Node.PathNode): boolean =>
  left.segments.length === right.segments.length &&
  left.segments.every((seg, index) => seg === right.segments[index])

/**
 * Whether `node` is guaranteed to evaluate to `null` (never a `Refusal`) whenever
 * `target` is `null`: used to allow `Null.isNull(p) || rule(p)` nullable Schema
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

/** Whether `left` is `Null.isNull(p)` for a `Path` `p` such that `right` is null whenever `p` is null. */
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

const cannotYieldRefusalOrNonFinite = (node: Node.Node): boolean =>
  cannotRefuse(node) || isSafeNumericFold(node)

const isArrayRead = (node: Node.Node): boolean =>
  (Node.$is('Lit')(node) && Array.isArray(node.value)) ||
  (Node.$is('Path')(node) && Option.exists(node.ast, ast => present(ast).every(SchemaAST.isArrays)))

export const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

const isNullOrKind = (node: Node.Node, expected: Node.ValueKind): boolean =>
  isNullLit(node) || Option.exists(kindOf(node), kind => kind === expected)

const isSafeIntReadOrNull = (node: Node.Node): boolean =>
  isNullLit(node) ||
  (Node.$is('Lit')(node)
    ? typeof node.value === 'number' && Number.isSafeInteger(node.value)
    : Node.$is('Path')(node) && isSafeRead(node))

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
        const onZeroNode = op.id === 'num.div' ? args[3] : args[2]
        const modeOk =
          op.id === 'num.rem' || (Node.$is('Lit')(args[2]) && isRoundingMode(args[2].value))
        const zeroSafe =
          (Node.$is('Lit')(onZeroNode) && onZeroNode.value === 'null') ||
          (Node.$is('Lit')(dNode) &&
            typeof dNode.value === 'number' &&
            Number.isSafeInteger(dNode.value) &&
            dNode.value !== 0)
        return !(
          modeOk &&
          zeroSafe &&
          nNode !== undefined &&
          dNode !== undefined &&
          isSafeRead(nNode) &&
          isSafeRead(dNode)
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
          present(ast).every(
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
 * (screened by `literal`), a safe-integer path (`Schema.Int`, `Money`,
 * `Decimal`), a bounded numeric path, or an already-clamped arithmetic call.
 */
export const isBoundedSafe = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) ||
  isSafeRead(node) ||
  (Node.$is('Path')(node) &&
    Option.exists(node.ast, ast =>
      Option.exists(maxAbsOfAst(ast), bound => bound <= Number.MAX_SAFE_INTEGER),
    )) ||
  (Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'num.mulScaled' ||
      node.op.id === 'num.neg' ||
      (arithmeticOperators.has(node.op.id) && !node.args.every(Node.$is('Lit')))))

/** Whether `node` can evaluate to text holding a NUL character on SQLite. */
export const mayHoldNul = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) =>
      Option.exists(ast, value =>
        present(value).some(
          member =>
            (SchemaAST.isString(member) && !isText(member)) ||
            (SchemaAST.isLiteral(member) &&
              typeof member.literal === 'string' &&
              member.literal.includes('\u0000')),
        ),
      ),
    Call: ({ op, args }) =>
      (op.returns === 'operand' || (Node.isForeign(op) && op.returns === 'text')) &&
      args.some(mayHoldNul),
    If: ({ then, otherwise }) => mayHoldNul(then) || mayHoldNul(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayHoldNul(branch)) || Option.exists(otherwise, mayHoldNul),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value }) =>
      (fold === 'min' || fold === 'max') && Option.exists(value, mayHoldNul),
  })

/** Whether `node` can evaluate to NaN on Postgres. */
export const mayBeNaN = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) =>
      Option.exists(ast, value =>
        present(value).some(member => SchemaAST.isNumber(member) && !isFiniteNumber(member)),
      ),
    Call: ({ op, args }) => !Node.isForeign(op) && op.returns === 'operand' && args.some(mayBeNaN),
    If: ({ then, otherwise }) => mayBeNaN(then) || mayBeNaN(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayBeNaN(branch)) || Option.exists(otherwise, mayBeNaN),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value }) =>
      (fold === 'sum' || fold === 'min' || fold === 'max') && Option.exists(value, mayBeNaN),
  })

export const integerArithmetic = (args: ReadonlyArray<Node.Node>): boolean =>
  !args.every(Node.$is('Lit')) && args.every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))

type NeedleKind = 'boolean' | 'number' | 'text' | 'unknown'

export const needleKind = (node: Node.Node): NeedleKind =>
  Node.$match(node, {
    Lit: ({ value }): NeedleKind =>
      typeof value === 'boolean'
        ? 'boolean'
        : typeof value === 'number'
          ? 'number'
          : typeof value === 'string'
            ? 'text'
            : 'unknown',
    Path: ({ ast }): NeedleKind => {
      if (Option.isNone(ast)) return 'unknown'
      const members = present(ast.value)
      if (members.length === 0) return 'unknown'
      if (members.every(SchemaAST.isBoolean)) return 'boolean'
      if (members.every(SchemaAST.isNumber)) return 'number'
      if (members.every(SchemaAST.isString)) return 'text'
      return 'unknown'
    },
    Call: ({ op }): NeedleKind =>
      op.returns === 'boolean'
        ? 'boolean'
        : op.returns === 'number'
          ? 'number'
          : op.returns === 'text'
            ? 'text'
            : 'unknown',
    If: ({ then }): NeedleKind => needleKind(then),
    Match: ({ cases }): NeedleKind => (cases.length > 0 ? needleKind(cases[0]![1]) : 'unknown'),
    Opaque: (): NeedleKind => 'unknown',
    Rows: ({ fold: { id: fold } }): NeedleKind =>
      fold === 'any' || fold === 'every'
        ? 'boolean'
        : fold === 'count' || fold === 'sum' || fold === 'min' || fold === 'max'
          ? 'number'
          : 'unknown',
  })
