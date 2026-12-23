/**
 * Part of the Shape fact: the kind of value a node gives (`operandKind`), and
 * whether every value it gives fits a foreign operation's declared argument
 * (`nodeFitsForeignArg`), which the fact's NUL and NaN queries ask of a
 * foreign call before trusting the Schema of its result.
 */
import { Match, Option, SchemaAST, type Schema } from 'effect'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import * as Node from '../node.js'
import { membersDroppingChecks, membersOf } from '../absenceShape.js'
import { declaresNoNul, isFiniteNumber, isInteger, isText } from '../schemaAdmits.js'
import { NumericCheck, readNumericCheck } from '../schemaNumericChecks.js'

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

/** The members of `target` a value may be shown to fit by: none where a check around them asks more. */
const membersToFit = (target: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const { members, checks } = membersOf(target)
  return checks.length === 0 ? members : []
}

const targetAcceptsNumber = (target: SchemaAST.AST, integer: boolean, finite: boolean): boolean =>
  membersToFit(target).some(member => {
    if (!SchemaAST.isNumber(member)) return false
    if (integer) return onlyNumericKinds(member, ['finite', 'int'])
    if (finite) return onlyNumericKinds(member, ['finite'])
    return flattenChecks(member.checks).length === 0
  })

const targetAcceptsText = (target: SchemaAST.AST, noNul: boolean): boolean =>
  membersToFit(target).some(member => {
    if (!SchemaAST.isString(member)) return false
    return noNul
      ? flattenChecks(member.checks).every(declaresNoNul)
      : flattenChecks(member.checks).length === 0
  })

const targetAcceptsBoolean = (target: SchemaAST.AST): boolean =>
  membersToFit(target).some(
    member => SchemaAST.isBoolean(member) && flattenChecks(member.checks).length === 0,
  )

/** Whether every value `source` holds other than null fits `target`, `check` deciding a literal. */
export const astFitsTarget = (
  source: SchemaAST.AST,
  target: SchemaAST.AST,
  check: (value: unknown) => boolean,
): boolean => {
  if (source === target) return true
  const members = membersDroppingChecks(source)
  if (members.length === 0) return true
  const targets = membersToFit(target)
  return members.every(member => {
    // A literal is asked of the whole target, checks and all.
    if (SchemaAST.isLiteral(member)) return check(member.literal)
    if (targets.some(each => memberWithinTarget(member, each, check))) return true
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
): boolean => {
  const literalValueFits = (value: unknown): boolean =>
    value === null || value === undefined || Node.isRefusal(value) || check.is(value)
  const memo = new Map<Node.Node, boolean>()
  const visit = (at: Node.Node): boolean => {
    const known = memo.get(at)
    if (known !== undefined) return known
    const result = Node.$match(at, {
      Lit: ({ value }) => literalValueFits(value),
      Path: ({ ast }) => Option.exists(ast, source => astFitsTarget(source, target.ast, check.is)),
      If: ({ then, otherwise }) => visit(then) && visit(otherwise),
      Match: ({ cases, otherwise }) =>
        cases.every(([, arm]) => visit(arm)) &&
        Option.match(otherwise, {
          onNone: () => true,
          onSome: visit,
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
          return args.every(visit)
        }
        if (op.id === 'arr.at') {
          const list = args[0]!
          const index = args[1]!
          if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
            const values: ReadonlyArray<unknown> = list.value
            const pos = literalPosition(index)
            return pos === undefined
              ? values.every(literalValueFits)
              : pos < 0 || pos >= values.length || literalValueFits(values[pos])
          }
          return Option.match(elementAstsAt(list, index), {
            onNone: () => false,
            onSome: asts => asts.every(el => astFitsTarget(el, target.ast, check.is)),
          })
        }
        const callKind = operandKind(at)
        if (callKind === 'number') return targetAcceptsNumber(target.ast, isAlwaysInteger(at), true)
        if (callKind === 'text') return targetAcceptsText(target.ast, true)
        if (callKind === 'boolean') return targetAcceptsBoolean(target.ast)
        return false
      },
      Rows: ({ fold: { id: fold }, value, op }) => {
        if (fold === 'any' || fold === 'every') return targetAcceptsBoolean(target.ast)
        if (fold === 'count' || fold === 'countDistinct' || fold === 'sum')
          return targetAcceptsNumber(target.ast, true, true)
        if (fold === 'min' || fold === 'max') {
          return targetAcceptsNumber(target.ast, isAlwaysInteger(at), true)
        }
        if (fold === 'reduce' && op !== undefined && op.result !== undefined) {
          return reduceInputWithin(op, value) && astFitsTarget(op.result.ast, target.ast, check.is)
        }
        return false
      },
    })
    memo.set(at, result)
    return result
  }
  return visit(node)
}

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

/** Whether a `rows.reduce` element expression, declared identity, and result-to-accumulator feed are proven within `op.args`. */
export const reduceInputWithin = (op: Node.ForeignOp, value: Option.Option<Node.Node>): boolean => {
  if (op.args === undefined || op.checkArgs === undefined) return true
  if (op.args.length !== 2 || op.checkArgs.length !== 2 || Option.isNone(value)) return false
  if (
    op.result === undefined ||
    !astFitsTarget(op.result.ast, op.args[0]!.ast, op.checkArgs[0]!.is)
  ) {
    return false
  }
  const identity = op.claims?.identity
  if (
    identity !== undefined &&
    !nodeFitsForeignArg(Node.Lit({ value: identity.value }), op.args[0]!, op.checkArgs[0]!)
  ) {
    return false
  }
  return nodeFitsForeignArg(value.value, op.args[1]!, op.checkArgs[1]!)
}

/**
 * What an operand holds, read from its Schema: a kind, `null` where it is only
 * ever null (a null literal, an empty list's elements), or `unknown`.
 */
export type OperandKind = Node.ValueKind | 'null' | 'unknown'

/** The kind of one value. */
export const ofValue = (value: unknown): OperandKind =>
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
export const joinKinds = (kinds: ReadonlyArray<OperandKind>): OperandKind => {
  const known = new Set(kinds.filter(kind => kind !== 'null'))
  if (known.size === 0) return 'null'
  return known.size === 1 ? [...known][0]! : 'unknown'
}

export const astOperandKind = (ast: SchemaAST.AST): OperandKind =>
  joinKinds(
    membersDroppingChecks(ast).map(member => {
      if (SchemaAST.isNumber(member)) return 'number'
      if (SchemaAST.isString(member) || SchemaAST.isTemplateLiteral(member)) return 'text'
      if (SchemaAST.isBoolean(member)) return 'boolean'
      if (SchemaAST.isLiteral(member)) return ofValue(member.literal)
      if (SchemaAST.isEnum(member))
        return joinKinds(member.enums.map(([, value]) => ofValue(value)))
      return 'unknown'
    }),
  )

/** A literal safe integer index; any other index names no one position (a fraction is refused). */
const literalPosition = (index: Node.Node): number | undefined =>
  Node.$is('Lit')(index) && Number.isSafeInteger(index.value) ? Number(index.value) : undefined

/**
 * The Schemas of what `arr.at(list, index)` reads, where `list` is a path
 * with a Schema: at a literal index, the position it names of each list or
 * tuple (a tuple's rest past its positions; none where neither holds one, and
 * the read is null); at any other index, every position and the rest.
 */
export const elementAstsAt = (
  list: Node.Node,
  index: Node.Node,
): Option.Option<ReadonlyArray<SchemaAST.AST>> => {
  if (!Node.$is('Path')(list) || Option.isNone(list.ast)) return Option.none()
  const members = membersDroppingChecks(list.ast.value)
  if (!members.every(SchemaAST.isArrays)) return Option.none()
  const at = literalPosition(index)
  return Option.some(
    members.flatMap(member =>
      at === undefined
        ? [...member.elements, ...member.rest]
        : at < 0
          ? []
          : at < member.elements.length
            ? [member.elements[at]!]
            : member.rest,
    ),
  )
}

/** The kind of what `arr.at(list, index)` reads. */
const elementKindAt = (list: Node.Node, index: Node.Node): OperandKind => {
  if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
    const values: ReadonlyArray<unknown> = list.value
    const at = literalPosition(index)
    return at === undefined ? joinKinds(values.map(ofValue)) : ofValue(values[at])
  }
  return Option.match(elementAstsAt(list, index), {
    onNone: (): OperandKind => 'unknown',
    onSome: asts => joinKinds(asts.map(astOperandKind)),
  })
}

/** The kind of `node`'s value as its Schema gives it, which SQL needs to compare it as evaluation does. */
export const operandKind = (node: Node.Node): OperandKind => {
  const memo = new Map<Node.Node, OperandKind>()
  const visit = (at: Node.Node): OperandKind => {
    const known = memo.get(at)
    if (known !== undefined) return known
    const kind: OperandKind = Node.$match(at, {
      Lit: ({ value }) => ofValue(value),
      Path: ({ ast }) =>
        Option.match(ast, { onNone: (): OperandKind => 'unknown', onSome: astOperandKind }),
      Call: ({ op, args }) =>
        !Node.isForeign(op) && op.id === 'arr.at'
          ? elementKindAt(args[0]!, args[1]!)
          : op.returns === 'operand'
            ? joinKinds(args.map(visit))
            : op.returns === 'object'
              ? 'unknown'
              : op.returns,
      If: ({ then, otherwise }) => joinKinds([visit(then), visit(otherwise)]),
      Match: ({ cases, otherwise }) =>
        joinKinds([
          ...cases.map(([, arm]) => visit(arm)),
          ...Option.toArray(Option.map(otherwise, visit)),
        ]),
      Opaque: (): OperandKind => 'unknown',
      Rows: ({ fold: { id: fold }, value, op }): OperandKind => {
        if (fold === 'any' || fold === 'every') return 'boolean'
        if (fold === 'count' || fold === 'countDistinct' || fold === 'sum') return 'number'
        if (fold === 'min' || fold === 'max' || fold === 'the') {
          return Option.match(value, { onNone: (): OperandKind => 'unknown', onSome: visit })
        }
        return fold === 'reduce' && op !== undefined && op.returns !== 'object'
          ? op.returns
          : 'unknown'
      },
    })
    memo.set(at, kind)
    return kind
  }
  return visit(node)
}
