/** What a node can do, read from its shape: whether it can refuse, hold NUL, or be NaN. */
import { Match, Option, SchemaAST, type Schema } from 'effect'
import { guardOf } from './fnGuard.js'
import { isAlwaysInteger, isIntegerOperand } from './ops/integerTerm.js'
import { cannotRefuse, isSafeRead, kindOf, maxAbsOfAst } from './ops/kind.js'
import { declaresNoNul, isFiniteNumber, isInteger, isText, present } from './schemaAdmits.js'
import { NumericCheck, readNumericCheck } from './schemaNumericChecks.js'
import { readerAst } from './pathSchema.js'
import { isOnZero, isRoundingMode } from './ops/num.js'
import * as Node from './node.js'

const presentReader = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  present(ast).map(readerAst)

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
  (Node.$is('Path')(node) &&
    Option.exists(node.ast, ast => presentReader(ast).every(SchemaAST.isArrays)))

export const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

const isNullOrKind = (node: Node.Node, expected: Node.ValueKind): boolean =>
  isNullLit(node) || Option.exists(kindOf(node), kind => kind === expected)

const isSafeIntReadOrNull = (node: Node.Node): boolean =>
  isNullLit(node) ||
  (Node.$is('Lit')(node)
    ? typeof node.value === 'number' && Number.isSafeInteger(node.value)
    : Node.$is('Path')(node) && isSafeRead(node))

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

/** Whether a value of `ast` can be text holding a NUL: template literals and string enums included. */
const astMayHoldNul = (ast: SchemaAST.AST): boolean =>
  present(ast).some(
    member =>
      (SchemaAST.isString(member) && !isText(member)) ||
      (SchemaAST.isTemplateLiteral(member) && member.parts.some(astMayHoldNul)) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'string' &&
        member.literal.includes('\u0000')) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => typeof value === 'string' && value.includes('\u0000'))),
  )

const astMayBeNaN = (ast: SchemaAST.AST): boolean =>
  present(ast).some(
    member =>
      (SchemaAST.isNumber(member) && !isFiniteNumber(member)) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'number' &&
        !Number.isFinite(member.literal)) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => typeof value === 'number' && !Number.isFinite(value))),
  )

const astProvenNoNul = (ast: SchemaAST.AST): boolean => {
  const members = present(ast)
  return (
    members.length > 0 &&
    members.every(
      member =>
        isText(member) ||
        (SchemaAST.isLiteral(member) &&
          typeof member.literal === 'string' &&
          !member.literal.includes('\u0000')) ||
        (SchemaAST.isEnum(member) &&
          member.enums.length > 0 &&
          member.enums.every(
            ([, value]) => typeof value === 'string' && !value.includes('\u0000'),
          )),
    )
  )
}

const astProvenFinite = (ast: SchemaAST.AST): boolean => {
  const members = present(ast)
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

const flattenChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check =>
    Match.valueTags(check, {
      FilterGroup: group => flattenChecks(group.checks),
      Filter: () => [check],
    }),
  )

const sameSchemaCheck = (
  have: SchemaAST.Check<unknown>,
  need: SchemaAST.Check<unknown>,
): boolean => {
  if (have === need) return true
  const h = have.annotations?.representation
  const n = need.annotations?.representation
  if (h?.id === undefined || n?.id === undefined || h.id !== n.id) return false
  return JSON.stringify(h.payload ?? null) === JSON.stringify(n.payload ?? null)
}

const memberWithinTarget = (
  member: SchemaAST.AST,
  target: SchemaAST.AST,
  check: (value: unknown) => boolean,
): boolean => {
  if (member === target) return true
  if (SchemaAST.isUnion(target)) {
    return target.types.some(t => memberWithinTarget(member, t, check))
  }
  if (SchemaAST.isLiteral(member)) return check(member.literal)
  if (SchemaAST.isEnum(member)) {
    return member.enums.length > 0 && member.enums.every(([, value]) => check(value))
  }
  if (member._tag !== target._tag) return false
  if (SchemaAST.isNumber(member) || SchemaAST.isString(member) || SchemaAST.isBoolean(member)) {
    const have = flattenChecks(member.checks)
    const need = flattenChecks(target.checks)
    return need.every(req => have.some(candidate => sameSchemaCheck(candidate, req)))
  }
  return false
}

const onlyNumericKinds = (ast: SchemaAST.AST, allowed: ReadonlyArray<'finite' | 'int'>): boolean =>
  SchemaAST.isNumber(ast) &&
  flattenChecks(ast.checks).every(check =>
    Option.exists(readNumericCheck(check), numeric =>
      NumericCheck.$is('Kind')(numeric) ? allowed.includes(numeric.kind) : false,
    ),
  )

const targetAcceptsNumber = (target: SchemaAST.AST, integer: boolean, finite: boolean): boolean =>
  present(target).some(member => {
    if (!SchemaAST.isNumber(member)) return false
    if (integer) return onlyNumericKinds(member, ['finite', 'int'])
    if (finite) return onlyNumericKinds(member, ['finite'])
    return flattenChecks(member.checks).length === 0
  })

const targetAcceptsText = (target: SchemaAST.AST, noNul: boolean): boolean =>
  present(target).some(member => {
    if (!SchemaAST.isString(member)) return false
    return noNul
      ? flattenChecks(member.checks).every(declaresNoNul)
      : flattenChecks(member.checks).length === 0
  })

const targetAcceptsBoolean = (target: SchemaAST.AST): boolean =>
  present(target).some(
    member => SchemaAST.isBoolean(member) && flattenChecks(member.checks).length === 0,
  )

const astFitsTarget = (
  source: SchemaAST.AST,
  target: SchemaAST.AST,
  check: (value: unknown) => boolean,
): boolean => {
  if (source === target) return true
  const members = present(source)
  if (members.length === 0) return true
  return members.every(member => {
    if (memberWithinTarget(member, target, check)) return true
    if (isInteger(member)) return targetAcceptsNumber(target, true, true)
    if (isFiniteNumber(member)) return targetAcceptsNumber(target, false, true)
    if (isText(member)) return targetAcceptsText(target, true)
    return false
  })
}

/**
 * Whether every value `node` may evaluate to (other than `null` or a refusal,
 * which `applyForeign` handles before `checkArgs`) is proven to fit `target`.
 */
export const nodeFitsForeignArg = (
  node: Node.Node,
  target: Schema.Top,
  check: Node.ForeignSchemaCheck,
): boolean =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value === null || value === undefined || Node.isRefusal(value) || check.is(value),
    Path: ({ ast }) => Option.exists(ast, source => astFitsTarget(source, target.ast, check.is)),
    If: ({ then, otherwise }) =>
      nodeFitsForeignArg(then, target, check) && nodeFitsForeignArg(otherwise, target, check),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => nodeFitsForeignArg(arm, target, check)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => nodeFitsForeignArg(arm, target, check),
      }),
    Opaque: () => false,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) {
        return (
          op.result !== undefined &&
          foreignCallArgsWithin(op, args) &&
          astFitsTarget(op.result.ast, target.ast, check.is)
        )
      }
      if (op.id === 'null.coalesce') {
        return args.every(arg => nodeFitsForeignArg(arg, target, check))
      }
      const callKind = operandKind(node)
      if (callKind === 'number') return targetAcceptsNumber(target.ast, isAlwaysInteger(node), true)
      if (callKind === 'text') return targetAcceptsText(target.ast, true)
      if (callKind === 'boolean') return targetAcceptsBoolean(target.ast)
      return false
    },
    Rows: ({ fold: { id: fold }, value, op }) => {
      if (fold === 'any' || fold === 'every') return targetAcceptsBoolean(target.ast)
      if (fold === 'count' || fold === 'sum') return targetAcceptsNumber(target.ast, true, true)
      if (fold === 'min' || fold === 'max') {
        return targetAcceptsNumber(target.ast, isAlwaysInteger(node), true)
      }
      if (fold === 'reduce' && op !== undefined && op.result !== undefined) {
        return reduceInputWithin(op, value) && astFitsTarget(op.result.ast, target.ast, check.is)
      }
      return false
    },
  })

/** Whether every argument of a foreign call is proven within `op.args`. */
export const foreignCallArgsWithin = (
  op: Node.ForeignOp,
  args: ReadonlyArray<Node.Node>,
): boolean => {
  if (op.args === undefined || op.checkArgs === undefined) return true
  return (
    args.length === op.args.length &&
    args.every((arg, i) => nodeFitsForeignArg(arg, op.args![i]!, op.checkArgs![i]!))
  )
}

/** Whether a `rows.reduce` element expression (and declared identity) is proven within `op.args`. */
export const reduceInputWithin = (op: Node.ForeignOp, value: Option.Option<Node.Node>): boolean => {
  if (op.args === undefined || op.checkArgs === undefined) return true
  if (op.args.length !== 2 || op.checkArgs.length !== 2 || Option.isNone(value)) return false
  const identity = op.claims?.identity
  if (
    identity !== undefined &&
    !nodeFitsForeignArg(Node.Lit({ value: identity.value }), op.args[0]!, op.checkArgs[0]!)
  ) {
    return false
  }
  return nodeFitsForeignArg(value.value, op.args[1]!, op.checkArgs[1]!)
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

/** Whether `node` can evaluate to text holding a NUL character on SQLite. */
export const mayHoldNul = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayHoldNul }),
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? foreignMayHoldNul(op, args)
        : op.returns === 'operand' && args.some(mayHoldNul),
    If: ({ then, otherwise }) => mayHoldNul(then) || mayHoldNul(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayHoldNul(branch)) || Option.exists(otherwise, mayHoldNul),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value, op }) =>
      ((fold === 'min' || fold === 'max') && Option.exists(value, mayHoldNul)) ||
      (fold === 'reduce' &&
        op !== undefined &&
        op.returns === 'text' &&
        (op.result === undefined ||
          !astProvenNoNul(op.result.ast) ||
          !reduceInputWithin(op, value) ||
          Option.exists(value, mayHoldNul))),
  })

/** Whether `node` can evaluate to NaN on Postgres. */
export const mayBeNaN = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) => Option.match(ast, { onNone: () => true, onSome: astMayBeNaN }),
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? foreignMayBeNaN(op, args)
        : op.returns === 'operand' && args.some(mayBeNaN),
    If: ({ then, otherwise }) => mayBeNaN(then) || mayBeNaN(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayBeNaN(branch)) || Option.exists(otherwise, mayBeNaN),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value, op }) =>
      ((fold === 'sum' || fold === 'min' || fold === 'max') && Option.exists(value, mayBeNaN)) ||
      (fold === 'reduce' &&
        op !== undefined &&
        op.returns === 'number' &&
        (op.result === undefined ||
          !astProvenFinite(op.result.ast) ||
          !reduceInputWithin(op, value) ||
          Option.exists(value, mayBeNaN))),
  })

export const integerArithmetic = (args: ReadonlyArray<Node.Node>): boolean =>
  !args.every(Node.$is('Lit')) && args.every(isIntegerOperand)

/**
 * What an operand holds, read from its Schema: a kind, `null` where it is only
 * ever null (a null literal, an empty list's elements), or `unknown`.
 */
export type OperandKind = Node.ValueKind | 'null' | 'unknown'

const ofValue = (value: unknown): OperandKind =>
  value === null || value === undefined
    ? 'null'
    : typeof value === 'number'
      ? 'number'
      : typeof value === 'string'
        ? 'text'
        : typeof value === 'boolean'
          ? 'boolean'
          : 'unknown'

/** The one kind of `kinds` beside null; `unknown` where they differ. */
const joinKinds = (kinds: ReadonlyArray<OperandKind>): OperandKind => {
  const known = new Set(kinds.filter(kind => kind !== 'null'))
  if (known.size === 0) return 'null'
  return known.size === 1 ? [...known][0]! : 'unknown'
}

export const astOperandKind = (ast: SchemaAST.AST): OperandKind =>
  joinKinds(
    present(ast).map(member => {
      if (SchemaAST.isNumber(member)) return 'number'
      if (SchemaAST.isString(member) || SchemaAST.isTemplateLiteral(member)) return 'text'
      if (SchemaAST.isBoolean(member)) return 'boolean'
      if (SchemaAST.isLiteral(member)) return ofValue(member.literal)
      if (SchemaAST.isEnum(member))
        return joinKinds(member.enums.map(([, value]) => ofValue(value)))
      return 'unknown'
    }),
  )

/** The kind of `node`'s value as its Schema gives it, which SQL needs to compare it as evaluation does. */
export const operandKind = (node: Node.Node): OperandKind =>
  Node.$match(node, {
    Lit: ({ value }) => ofValue(value),
    Path: ({ ast }) =>
      Option.match(ast, { onNone: (): OperandKind => 'unknown', onSome: astOperandKind }),
    Call: ({ op, args }) =>
      op.returns === 'operand'
        ? joinKinds(args.map(operandKind))
        : op.returns === 'object'
          ? 'unknown'
          : op.returns,
    If: ({ then, otherwise }) => joinKinds([operandKind(then), operandKind(otherwise)]),
    Match: ({ cases, otherwise }) =>
      joinKinds([
        ...cases.map(([, arm]) => operandKind(arm)),
        ...Option.toArray(Option.map(otherwise, operandKind)),
      ]),
    Opaque: (): OperandKind => 'unknown',
    Rows: ({ fold: { id: fold }, value, op }): OperandKind => {
      if (fold === 'any' || fold === 'every') return 'boolean'
      if (fold === 'count' || fold === 'sum') return 'number'
      if (fold === 'min' || fold === 'max') {
        return Option.match(value, { onNone: (): OperandKind => 'unknown', onSome: operandKind })
      }
      return fold === 'reduce' && op !== undefined && op.returns !== 'object'
        ? op.returns
        : 'unknown'
    },
  })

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
