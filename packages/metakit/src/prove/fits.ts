import { Option, Schema, SchemaAST } from 'effect'
import { CheckMeaning, declaresNoNul, readCheck } from '../build.js'
import type * as Expr from '../expr.js'
import * as Node from '../node.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { coalesceOp } from '../ops/optOps.js'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { isPortableRead } from '../ops/kind.js'
import { isInteger, present } from '../schemaAdmits.js'
import { numericKindOfId, readTextCheck, TextCheck } from '../schemaNumericChecks.js'
import { isNullOp } from '../ops/optOps.js'
import { gtOp, gteOp, ltOp, lteOp } from '../ops/ord.js'
import { lenOp } from '../ops/str.js'
import { textChecksOf } from '../ops/textChecks.js'
import * as Path from '../path.js'
import { takesExactly } from '../variantWrite.js'
import { LowerUnsupportedError } from '../passes/error.js'
import { readName, unsupported } from './lower.js'
import { patchFits, type FieldFits } from './patchRows.js'
import { shapeOf, type NullWrite, type PathInfo, type Shape, type Sort } from './shape.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const SELF = Node.Path({ segments: [], ast: Option.none() })

/** The checks that make a number an integer or finite (`Schema.Int`, `Schema.Finite`). */
export const makesFinite = (id: string): boolean => Option.isSome(numericKindOfId(id))

const listUndecided = (): LowerUnsupportedError =>
  unsupported('a write into a list whose checks or elements’ checks the solver does not model')

const unmodelledTextCheckId = (ast: SchemaAST.AST): string | undefined => {
  const find = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): string | undefined => {
    for (const check of checks) {
      if (check._tag === 'FilterGroup') {
        const inner = find(check.checks)
        if (inner !== undefined) return inner
        continue
      }
      if (declaresNoNul(check)) continue
      const meaning = readCheck(check, SELF, ast)
      if (CheckMeaning.$is('Kind')(meaning) && meaning.kind === 'noNul') continue
      // A length bound is modelled: `textChecksOf` reads it and `textFits` says it.
      const text = readTextCheck(check)
      if (Option.isSome(text) && TextCheck.$is('Length')(text.value)) continue
      return meaning.id
    }
    return undefined
  }
  return find(ast.checks ?? [])
}

/**
 * What the checks on a text field ask of a written value, as goals: its
 * length, by `str.len`, which counts characters where a Schema counts UTF-16
 * units (one or two a character), so a maximum `m` is shown of `m / 2`
 * characters. A check no goal says (a pattern), or no NUL where the value
 * may hold one, leaves the proof undecided.
 */
const textFits = (info: PathInfo, value: Node.Node): ReadonlyArray<Node.Node> => {
  const checks = info.text
  if (!checks.modelled) {
    const id = unmodelledTextCheckId(info.ast)
    throw unsupported(
      id !== undefined
        ? `a check on text (${id}) the solver does not model`
        : 'a check on text the solver does not model',
    )
  }
  const made = Node.$is('Call')(value) && value.op.returns === 'text'
  if (checks.nulFree && !made && !isPortableRead(value)) {
    throw unsupported('text that may hold a NUL written to a field that refuses one')
  }
  const length = call(lenOp, value)
  return [
    ...(checks.minLength > 0 ? [call(gteOp, length, lit(checks.minLength))] : []),
    ...(Number.isFinite(checks.maxLength)
      ? [call(lteOp, length, lit(Math.floor(checks.maxLength / 2)))]
      : []),
  ]
}

/**
 * Whether `ast` admits every value of its type: no check and no literal at
 * any depth, so a written value of the type fits it whatever it holds.
 */
const admitsEveryValue = (ast: SchemaAST.AST): boolean => {
  if ((ast.checks ?? []).length > 0) return false
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)) return true
  if (SchemaAST.isString(ast) || SchemaAST.isNumber(ast) || SchemaAST.isBoolean(ast)) return true
  if (SchemaAST.isUnion(ast)) return ast.types.every(admitsEveryValue)
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].every(admitsEveryValue)
  return false
}

/**
 * Whether every check on a list is a length bound, which the state's rules say, or
 * the uniqueness of a keyed list's key, which a step keeps by refusing a write that
 * repeats one (`duplicate-key`).
 */
const onlyLengthChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined): boolean =>
  (checks ?? []).every(check => {
    if (check._tag === 'FilterGroup') return onlyLengthChecks(check.checks)
    if (Path.isKeyedCheckId(check.annotations?.['representation']?.['id'])) return true
    const text = readTextCheck(check)
    return Option.isSome(text) && TextCheck.$is('Length')(text.value)
  })

/**
 * What a list Schema with a check at some depth (`admitsEveryValue` false)
 * asks of a written value, as goals: the solver models a list by its count
 * and members, never by what its elements' Schema checks. A literal is asked
 * of the Schema; a copy of a field of the same Schema fits; an element put
 * in by `append` or `include` is asked what that element's own field would
 * be, and taken out by `exclude` asks nothing, each over a list that fits; a patch
 * asks each row it rewrites to meet its row's Schema (`patchFits`). A length
 * bound or a keyed list's key on the list itself is no goal here: the state's rules
 * say the first and the step keeps the second. Any other check on the list, or other
 * write, leaves the proof undecided.
 */
/**
 * What an element written into a list asks of its value, as goals: nothing
 * for a copy of a field of the element's own Schema, as a copy of the list
 * asks nothing; otherwise what that element's own field would ask.
 */
const elementFits = (
  elementAst: SchemaAST.AST,
  element: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (Node.$is('Path')(element) && shape.paths.get(readName(element))?.ast === elementAst) {
    return []
  }
  const elementInfo = shapeOf([[[], Schema.make(elementAst)]]).paths.get(Path.format([]))!
  // As for a union's member: a scalar's goals say its bounds, not that it is an integer or finite.
  const said =
    present(elementAst).some(SchemaAST.isArrays) ||
    (elementInfo.literals.length > 0 && elementInfo.sort !== 'other') ||
    Option.exists(writtenKind(element, shape), kind => sayable(elementAst, kind, element))
  if (!said) throw listUndecided()
  return writtenFits(elementInfo, element, shape)
}

const listFits = (ast: SchemaAST.AST, value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> => {
  const undecided = listUndecided
  const [list] = present(ast)
  if (list === undefined || !SchemaAST.isArrays(list)) throw undecided()
  return Node.$match(value, {
    Lit: ({ value: written }) => [lit(Schema.is(Schema.make<Schema.Top>(ast))(written))],
    Path: path => {
      if (shape.paths.get(readName(path))?.ast === ast) return []
      throw undecided()
    },
    Call: ({ op, args }) => {
      if (op.id === 'arr.with') {
        const [base, index, element] = args
        if (
          base === undefined ||
          index === undefined ||
          element === undefined ||
          !onlyLengthChecks(list.checks) ||
          list.rest.length > 1
        ) {
          throw undecided()
        }
        // Each position the index may name asks the value to fit that position's Schema; an
        // index naming none (or null) refuses the step or writes no list, which asks nothing here.
        const named: ReadonlyArray<readonly [SchemaAST.AST, Node.Node]> = [
          ...list.elements.map((position, at) => [position, call(isOp, index, lit(at))] as const),
          ...list.rest.map(
            rest =>
              [
                rest,
                call(coalesceOp, call(gteOp, index, lit(list.elements.length)), lit(false)),
              ] as const,
          ),
        ]
        return [
          ...listFits(ast, base, shape),
          ...named.flatMap(([position, names]) =>
            elementFits(position, element, shape).map(goal => call(orOp, call(notOp, names), goal)),
          ),
        ]
      }
      const [base, element] = args
      const added = op.id === 'arr.append' || op.id === 'arr.include'
      if (
        (!added && op.id !== 'arr.exclude') ||
        base === undefined ||
        element === undefined ||
        !onlyLengthChecks(list.checks) ||
        list.elements.length > 0 ||
        list.rest.length !== 1
      ) {
        throw undecided()
      }
      const kept = listFits(ast, base, shape)
      if (!added) return kept
      return [...kept, ...elementFits(list.rest[0]!, element, shape)]
    },
    // Each arm asks its goals where the condition takes it; a null condition writes null,
    // which the caller's `guardNull` answers.
    If: ({ cond, then, otherwise }) => [
      ...listFits(ast, then, shape).map(goal =>
        call(orOp, call(notOp, call(isOp, cond, lit(true))), goal),
      ),
      ...listFits(ast, otherwise, shape).map(goal =>
        call(orOp, call(notOp, call(isOp, cond, lit(false))), goal),
      ),
    ],
    Match: () => {
      throw undecided()
    },
    Opaque: () => {
      throw undecided()
    },
    Rows: rows => {
      if (!onlyLengthChecks(list.checks)) throw undecided()
      return patchFits(ast, list, rows, shape, patchedField, undecided)
    },
  })
}

/**
 * What a field a patch sets asks of the value written to it (`patchFits`): a
 * literal the field's Schema takes, or `writtenFits` of a value whose kind a
 * goal of the field can say. A check no rule reads is said only where it makes
 * the field's number an integer or finite, which `sayable` asks of the value,
 * or is a check on text, which `textFits` says or refuses; any other may refuse
 * what the goals let through, and leaves the proof undecided.
 */
const patchedField: FieldFits = ({ info, declared, value, unread, shape }) => {
  if (Node.$is('Lit')(value)) return [lit(takesExactly(declared, value.value ?? null))]
  const saidUnread = (check: Expr.UnreadCheck) =>
    check.at.length === 1 && (info.sort === 'text' || Option.exists(check.id, makesFinite))
  const members = present(declared)
  const said =
    (unread.length === 0 && info.literals.length > 0 && info.sort !== 'other') ||
    (members.length === 1 &&
      unread.every(saidUnread) &&
      Option.exists(writtenKind(value, shape), kind => sayable(members[0]!, kind, value)))
  if (!said) throw listUndecided()
  return writtenFits(info, value, shape)
}

/**
 * A term over the state before the step, true where null written at `info`
 * leaves a state its Schema takes (`PathInfo.nullWrite`): always where the
 * field takes null, and where an optional key is absent (`writeAt` leaves it
 * out). A step whose write has a parent that holds no value is refused, and
 * `solveTransition` assumes none is.
 */
const nullFits = (info: PathInfo): boolean | Node.Node => {
  const byWrite: Readonly<Record<NullWrite, () => boolean | Node.Node>> = {
    fits: () => true,
    whereAbsent: () => call(isNullOp, Node.Path({ segments: info.segments, ast: Option.none() })),
    refused: () => false,
  }
  return byWrite[info.nullWrite]()
}

/** Whether `node` can be null, read off its form: an operator is null only of a null operand. */
const mayBeNull = (node: Node.Node, shape: Shape): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined,
    Path: path =>
      Option.match(Option.fromUndefinedOr(shape.paths.get(readName(path))), {
        onNone: () => true,
        onSome: info => info.flags.length > 0,
      }),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'arr.at' || op.id === 'rec.get') return true
      if (op.id === 'num.div' || op.id === 'num.rem') {
        const onZero = op.id === 'num.div' ? args[3] : args[2]
        const refusesZero =
          (op.id === 'num.rem' && onZero === undefined) ||
          (onZero !== undefined && Node.$is('Lit')(onZero) && onZero.value === 'refuse')
        if (!refusesZero) return true
      }
      if (op.id === 'null.coalesce') return args.every(arg => mayBeNull(arg, shape))
      if (op.id === 'eq.among') {
        const candidates = args[1]
        const hasNullCandidate =
          candidates !== undefined &&
          Node.$is('Lit')(candidates) &&
          Array.isArray(candidates.value) &&
          candidates.value.some(item => item === null || item === undefined)
        return hasNullCandidate || mayBeNull(args[0]!, shape)
      }
      return (
        (op.nulls === 'strict' || op.id === 'bool.and' || op.id === 'bool.or') &&
        args.some(arg => mayBeNull(arg, shape))
      )
    },
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(part => mayBeNull(part, shape)),
    Match: () => true,
    Opaque: () => true,
    // A patch rewrites the rows of its list, so it is null only where the list is.
    Rows: ({ fold, over }) =>
      fold.id !== 'patch' || !Node.RowsOver.$is('List')(over) || mayBeNull(over.list, shape),
  })

/** `fits`, each asked of a value that is not null, and null written only where it fits (`nullFits`). */
const guardNull = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
  fits: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> => {
  const isNull = call(isNullOp, value)
  const whereNull = nullFits(info)
  if (whereNull === true) return fits.map(fit => call(orOp, isNull, fit))
  if (!mayBeNull(value, shape)) return fits
  if (whereNull === false) return [call(notOp, isNull), ...fits]
  return [call(orOp, call(notOp, isNull), whereNull), ...fits.map(fit => call(orOp, isNull, fit))]
}

/**
 * What the state Schema asks of a written field beyond its rules: null is
 * written only where it leaves a state the Schema takes (`nullFits`), and a
 * bound or a set of literals declared inside `NullOr` or `optional` (which no
 * rule reads) holds of what is written.
 */
export const writtenFits = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (present(info.ast).some(SchemaAST.isArrays) && !admitsEveryValue(info.ast)) {
    return guardNull(info, value, shape, listFits(info.ast, value, shape))
  }
  const bound = (op: Node.Op, limit: Option.Option<number>): ReadonlyArray<Node.Node> =>
    Option.match(limit, { onNone: () => [], onSome: at => [call(op, value, lit(at))] })
  const fits = [
    ...bound(gteOp, info.min),
    ...bound(lteOp, info.max),
    ...bound(gtOp, info.exclusiveMin),
    ...bound(ltOp, info.exclusiveMax),
    ...(info.sort === 'text' ? textFits(info, value) : []),
    ...(info.literals.length > 0 && info.sort !== 'other'
      ? [call(inOp, value, lit(info.literals))]
      : []),
  ]
  return guardNull(info, value, shape, fits)
}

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
export const saysEveryCheck = (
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
const sayable = (member: SchemaAST.AST, kind: Node.ValueKind, value: Node.Node): boolean => {
  if (SchemaAST.isLiteral(member)) return Option.contains(literalKind(member.literal), kind)
  if (kind === 'boolean') return SchemaAST.isBoolean(member)
  if (kind === 'text') return SchemaAST.isString(member) && textChecksOf(member).modelled
  return (
    SchemaAST.isNumber(member) &&
    saysEveryCheck(member, member.checks ?? []) &&
    (!isInteger(member) || isAlwaysInteger(value))
  )
}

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
      Option.flatMap(Option.fromUndefinedOr(shape.paths.get(readName(path))), info =>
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

/**
 * What a write into a union field asks, as goals: the solver holds a union as
 * a token, so no goal of the field says which member a written value is (a
 * number written into `Union(Int, String)` may be a fraction). The value fits
 * some member it can be said to fit (`sayable`), checked as that member's own
 * field would be: a disjunction that leaves out the members it cannot say, so
 * proving it proves the write fits, and a counterexample stands only once it
 * replays. A literal the union admits, or a copy of a field of the same
 * Schema, fits outright; a write of no known kind, or that no member can be
 * said to take, leaves the proof undecided. A set of literals of one kind is
 * already a goal of `writtenFits` (`in`); a check on the union itself is a
 * rule, or a gap Tier 3 records where no reader reads it.
 */
export const unionFits = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (!SchemaAST.isUnion(info.ast) || (info.literals.length > 0 && info.sort !== 'other')) return []
  const admitted = Node.$match(value, {
    Lit: ({ value: written }) => Schema.is(Schema.make(info.ast))(written),
    Path: path => shape.paths.get(readName(path))?.ast === info.ast,
    Call: () => false,
    If: () => false,
    Match: () => false,
    Opaque: () => false,
    Rows: () => false,
  })
  if (admitted) return []
  const undecided = unsupported(
    `a write into the union "${Path.format(info.segments)}" that no member the solver says takes`,
  )
  const kind = Option.getOrThrowWith(writtenKind(value, shape), () => undecided)
  // A member's goals, or none where `writtenFits` cannot say them (text that may hold a NUL).
  const fitsMember = (member: SchemaAST.AST): ReadonlyArray<Node.Node> => {
    const memberInfo = shapeOf([[[], Schema.make(member)]]).paths.get(Path.format([]))!
    try {
      const goals = writtenFits(memberInfo, value, shape)
      return [goals.length === 0 ? lit(true) : goals.reduce((all, goal) => call(andOp, all, goal))]
    } catch (error) {
      if (error instanceof LowerUnsupportedError) return []
      throw error
    }
  }
  const fits = present(info.ast)
    .filter(member => sayable(member, kind, value))
    .flatMap(fitsMember)
  if (fits.length === 0) throw undecided
  const some = fits.reduce((any, fit) => call(orOp, any, fit))
  return [info.flags.length > 0 ? call(orOp, call(isNullOp, value), some) : some]
}
