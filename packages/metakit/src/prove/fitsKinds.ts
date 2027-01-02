/**
 * What kind a value written into the state is, and whether a Schema member can
 * be said to take a value of that kind: the readings `fits.ts` builds a write's
 * goals from.
 */
import { Option, SchemaAST } from 'effect'
import { CheckMeaning, readCheck } from '../build.js'
import { heldRead } from '../abstract/readers.js'
import * as Node from '../node.js'
import { heldAt } from './placeRead.js'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { textChecksOf } from '../ops/textChecks.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isInteger } from '../schemaAdmits.js'
import type { Shape, Sort } from './shape.js'

const SELF = heldRead([])

const isSimpleNumericBound = (node: Node.Node): boolean =>
  Node.$is('Call')(node) &&
  node.args.length === 2 &&
  node.args[0] === SELF &&
  Node.$is('Lit')(node.args[1]!) &&
  (node.op.id === 'ord.gte' ||
    node.op.id === 'ord.gt' ||
    node.op.id === 'ord.lte' ||
    node.op.id === 'ord.lt')

/**
 * Whether `expr` is one of the numeric bounds `writtenFits` says as goals
 * (`isGreaterThan`, `isGreaterThanOrEqualTo`, `isLessThan`, `isLessThanOrEqualTo`,
 * or `isBetween`). Other terms (such as `isMultipleOf`) are not modeled by `shape.ts`.
 */
const isSaidNumericBound = (expr: Node.Node): boolean =>
  isSimpleNumericBound(expr) ||
  (Node.$is('Call')(expr) &&
    expr.op.id === 'bool.and' &&
    expr.args.length === 2 &&
    isSimpleNumericBound(expr.args[0]!) &&
    isSimpleNumericBound(expr.args[1]!))

/** Whether every check in `checks` is one `writtenFits` says as a goal. */
const saysEveryCheck = (
  ast: SchemaAST.AST,
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
): boolean =>
  checks.every(check => {
    const said = CheckMeaning.$match(readCheck(check, SELF, ast), {
      Kind: ({ kind }) => kind === 'int' || kind === 'finite',
      Term: ({ expr }) => isSaidNumericBound(expr),
      Refused: () => false,
    })
    if (said) return true
    return check._tag === 'FilterGroup' && saysEveryCheck(ast, check.checks)
  })

/**
 * Whether a value of `kind` (`writtenKind`: finite where a number) can be said to
 * fit `member` by `writtenFits` of the member alone: a literal or a scalar of
 * its kind whose checks are bounds, text lengths, or (of an integer, only when
 * the value is one) `isInt`. A struct, an array, or a check no goal says is not.
 */
export const sayable = (member: SchemaAST.AST, kind: Node.ValueKind, value: Node.Node): boolean => {
  if (SchemaAST.isLiteral(member)) return Option.contains(literalKind(member.literal), kind)
  if (kind === 'boolean') return SchemaAST.isBoolean(member)
  if (kind === 'text') return SchemaAST.isString(member) && textChecksOf(member).modelled
  return (
    SchemaAST.isNumber(member) &&
    saysEveryCheck(member, member.checks ?? []) &&
    (!isInteger(member) || isAlwaysInteger(value))
  )
}

/**
 * Whether `ast` holds no value of `kind` but null: each of its other members is
 * a scalar or a literal of another kind, or a list. A member this does not read
 * (a struct, a declaration, `Unknown`) may hold one.
 */
export const refusesKind = (ast: SchemaAST.AST, kind: Node.ValueKind): boolean =>
  membersDroppingChecks(ast).every(member => {
    if (SchemaAST.isLiteral(member)) return !Option.contains(literalKind(member.literal), kind)
    if (SchemaAST.isString(member)) return kind !== 'text'
    if (SchemaAST.isNumber(member)) return kind !== 'number'
    if (SchemaAST.isBoolean(member)) return kind !== 'boolean'
    return SchemaAST.isArrays(member)
  })

const sortKinds: Readonly<Partial<Record<Sort, Node.ValueKind>>> = {
  int: 'number',
  real: 'number',
  text: 'text',
  bool: 'boolean',
}

/** The kind of a literal: a finite number, text or a boolean. */
export const literalKind = (value: unknown): Option.Option<Node.ValueKind> => {
  if (typeof value === 'number')
    return Number.isFinite(value) ? Option.some('number') : Option.none()
  if (typeof value === 'string') return Option.some('text')
  return typeof value === 'boolean' ? Option.some('boolean') : Option.none()
}

/** The one kind all of `kinds` are, where each is known and they agree. */
const sameKind = (
  kinds: ReadonlyArray<Option.Option<Node.ValueKind>>,
): Option.Option<Node.ValueKind> => {
  const [first = Option.none()] = kinds
  return kinds.every(
    kind => Option.isSome(kind) && Option.isSome(first) && kind.value === first.value,
  )
    ? first
    : Option.none()
}

/**
 * What a written value is where it is neither null nor refused, none where
 * unknown: a path's kind read off its shape (a set of literals of one kind is
 * that kind, and a number only where the Schema refuses NaN and the
 * infinities), an operation's off its result or its operands'.
 */
export const writtenKind = (node: Node.Node, shape: Shape): Option.Option<Node.ValueKind> => {
  const read = (child: Node.Node) => writtenKind(child, shape)
  return Node.$match(node, {
    Lit: ({ value }) => literalKind(value),
    Path: path =>
      Option.flatMap(Option.fromUndefinedOr(heldAt(shape, path)), info =>
        sortKinds[info.sort] === 'number' && !info.finite
          ? Option.none()
          : Option.fromUndefinedOr(sortKinds[info.sort]),
      ),
    Call: ({ op, args }) =>
      op.returns === 'operand'
        ? sameKind(args.map(read))
        : op.returns === 'object'
          ? Option.none()
          : Option.some(op.returns),
    If: ({ then, otherwise }) => sameKind([read(then), read(otherwise)]),
    Match: ({ cases, otherwise }) =>
      sameKind([
        ...cases.map(([, arm]) => read(arm)),
        ...Option.toArray(Option.map(otherwise, read)),
      ]),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })
}
