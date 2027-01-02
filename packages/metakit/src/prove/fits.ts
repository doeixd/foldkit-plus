import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { CheckMeaning, declaresNoNul, readCheck } from '../build.js'
import type * as Expr from '../expr.js'
import { heldRead } from '../abstract/readers.js'
import * as Node from '../node.js'
import { heldAt, storedAt } from './placeRead.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { coalesceOp } from '../ops/optOps.js'
import { countOp } from '../ops/arrOps.js'
import { isPortableRead } from '../ops/kind.js'
import { membersDroppingChecks, membersOf } from '../absenceShape.js'
import { isLengthCheck } from '../passes/shapeSchema.js'
import { numericKindOfId } from '../schemaNumericChecks.js'
import { isNullOp } from '../ops/optOps.js'
import { gtOp, gteOp, ltOp, lteOp } from '../ops/ord.js'
import { lenOp } from '../ops/str.js'
import * as Path from '../path.js'
import { storesExactly, takesExactly } from '../storesExactly.js'
import { LowerUnsupportedError } from '../passes/error.js'
import { unsupported } from './lower.js'
import { refusesKind, sayable, writtenKind } from './fitsKinds.js'
import { patchFits, type FieldFits } from './patchRows.js'
import { shapeOf, type PathInfo, type Shape } from './shape.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const SELF = heldRead([])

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
      if (isLengthCheck(check)) continue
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
 * Whether every check on a list is a length bound, which the state's rules say, or
 * the uniqueness of a keyed list's key, which a step keeps by refusing a write that
 * repeats one (`duplicate-key`).
 */
const onlyLengthChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined): boolean =>
  (checks ?? []).every(check => {
    if (check._tag === 'FilterGroup') return onlyLengthChecks(check.checks)
    if (Path.isKeyedCheckId(check.annotations?.['representation']?.['id'])) return true
    return isLengthCheck(check)
  })

/**
 * What an element written into a list asks of its value, as goals: nothing
 * for a copy of a field of the element's own Schema, as a copy of the list
 * asks nothing; that it is null where it is of a kind the element's Schema
 * holds none of (text written where a tuple's position is a number); otherwise
 * what that element's own field would ask.
 */
const elementFits = (
  elementAst: SchemaAST.AST,
  element: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (Node.$is('Path')(element) && storedAt(shape, element)?.ast === elementAst) {
    return []
  }
  const elementInfo = shapeOf([[[], Schema.make(elementAst)]]).paths.get(Path.format([]))!
  const kind = writtenKind(element, shape)
  // A value of a kind the element's Schema holds none of fits it only as null.
  if (Option.exists(kind, kind => refusesKind(elementAst, kind))) {
    return guardNull(elementInfo, element, shape, [lit(false)])
  }
  if (membersOf(elementAst).checks.length > 0) throw listUndecided()
  // As for a union's member: a scalar's goals say its bounds, not that it is an integer or finite.
  const said =
    membersDroppingChecks(elementAst).some(SchemaAST.isArrays) ||
    (elementInfo.literals.length > 0 && elementInfo.sort !== 'other') ||
    Option.exists(kind, kind => sayable(elementAst, kind, element))
  if (!said) throw listUndecided()
  return writtenFits(elementInfo, element, shape)
}

/**
 * What a list Schema with a check at some depth (`admitsEveryValue` false)
 * asks of a written value, as goals: the solver models a list by its count
 * and members, never by what its elements' Schema checks. A literal is asked
 * of the Schema; a copy of a field of the same Schema fits; an element written
 * by `with` is asked what each position its index may name would ask; one put
 * in by `append` (past a tuple's fixed positions, into its rest) or `include` is
 * asked what that element's own field would be, and taken out by `exclude` asks
 * nothing, each over a list that fits; a patch asks each row it rewrites to meet
 * its row's Schema (`patchFits`). A length bound or a keyed list's key on the list
 * itself is no goal here: the state's rules say the first and the step keeps the
 * second. Any other check on the list, or other write, leaves the proof undecided.
 */
const listFits = (ast: SchemaAST.AST, value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> => {
  const undecided = listUndecided
  const [list] = membersDroppingChecks(ast)
  if (list === undefined || !SchemaAST.isArrays(list)) throw undecided()
  return Node.$match(value, {
    Lit: ({ value: written }) => {
      if (!onlyLengthChecks(list.checks)) {
        if (!Array.isArray(written)) return [lit(false)]
        throw undecided()
      }
      return [lit(Schema.is(Schema.make<Schema.Top>(ast))(written))]
    },
    Path: path => {
      if (storedAt(shape, path)?.ast === ast) return []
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
        // A rest position is named only below the list's count, so a refutation is a list that
        // holds the position written.
        const named: ReadonlyArray<readonly [SchemaAST.AST, Node.Node]> = [
          ...list.elements.map((position, at) => [position, call(isOp, index, lit(at))] as const),
          ...list.rest.map(
            rest =>
              [
                rest,
                call(
                  coalesceOp,
                  call(
                    andOp,
                    call(gteOp, index, lit(list.elements.length)),
                    call(ltOp, index, call(countOp, base)),
                  ),
                  lit(false),
                ),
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
      if (
        (op.id === 'set.union' || op.id === 'set.intersect' || op.id === 'set.difference') &&
        args.length === 2 &&
        onlyLengthChecks(list.checks) &&
        list.elements.length === 0 &&
        list.rest.length === 1
      ) {
        return [...listFits(ast, args[0]!, shape), ...listFits(ast, args[1]!, shape)]
      }
      if (
        op.id === 'arr.move' &&
        args[0] !== undefined &&
        onlyLengthChecks(list.checks) &&
        list.elements.length === 0 &&
        list.rest.length === 1
      ) {
        return listFits(ast, args[0], shape)
      }
      const [base, element] = args
      const added = op.id === 'arr.append' || op.id === 'arr.include'
      // An element appended to a fitting list lands past its fixed positions, in its rest,
      // unless one is optional; a set operation reorders the list, which a fixed position does
      // not survive.
      const fixedKept =
        op.id === 'arr.append'
          ? !list.elements.some(element => absenceOf(element).forms.omitted)
          : list.elements.length === 0
      if (
        (!added && op.id !== 'arr.exclude') ||
        base === undefined ||
        element === undefined ||
        !onlyLengthChecks(list.checks) ||
        !fixedKept ||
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
      if (
        rows.fold.id === 'keep' &&
        Node.RowsOver.$is('List')(rows.over) &&
        list.elements.length === 0 &&
        list.rest.length === 1
      ) {
        return listFits(ast, rows.over.list, shape)
      }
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
  if (Node.$is('Lit')(value)) {
    // A null is asked as written: it stores the field's absence, which is no value to hold.
    const written = value.value ?? null
    return [lit(written === null ? takesExactly(declared, null) : storesExactly(declared, written))]
  }
  const saidUnread = (check: Expr.UnreadCheck) =>
    check.at.length === 1 && (info.sort === 'text' || Option.exists(check.id, makesFinite))
  const members = membersDroppingChecks(declared)
  const said =
    (unread.length === 0 && info.literals.length > 0 && info.sort !== 'other') ||
    (members.length === 1 &&
      unread.every(saidUnread) &&
      Option.exists(writtenKind(value, shape), kind => sayable(members[0]!, kind, value)))
  if (!said) throw listUndecided()
  return writtenFits(info, value, shape)
}

/**
 * Whether null written at `info` leaves a state its Schema takes
 * (`PathInfo.nullWrite`): wherever the field holds an absence, whatever the
 * state held. A step whose write has a parent that holds no value
 * is refused, and `solveTransition` assumes none is.
 */
const nullFits = (info: PathInfo): boolean => info.nullWrite === 'fits'

/** The proof left undecided at `at`, a place whose own check does not say whether it takes a null. */
export const nullUnsaid = (at: ReadonlyArray<string>) =>
  unsupported(`whether "${Path.format(at)}" takes a null, which its own check does not say`)

/** Whether `node` can be null, read off its form: an operator is null only of a null operand. */
const mayBeNull = (node: Node.Node, shape: Shape): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined,
    Path: path =>
      Option.match(Option.fromUndefinedOr(heldAt(shape, path)), {
        onNone: () => true,
        onSome: info => info.flags.length > 0,
      }),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'arr.at' || op.id === 'rec.get' || op.id === 'value.as') return true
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
  if (info.nullWrite === 'unknown') throw nullUnsaid(info.segments)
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
  if (membersDroppingChecks(info.ast).some(SchemaAST.isArrays)) {
    return guardNull(info, value, shape, listFits(info.ast, value, shape))
  }
  const bound = (op: Node.Op, limit: Option.Option<number>): ReadonlyArray<Node.Node> =>
    Option.match(limit, { onNone: () => [], onSome: at => [call(op, value, lit(at))] })
  const literalGoals = (): ReadonlyArray<Node.Node> => {
    if (info.literals.length === 0 || info.sort === 'other') return []
    if (
      info.sort === 'text' &&
      info.literals.some(item => typeof item === 'string' && item.includes('\uFFFD'))
    ) {
      if (Node.$is('Lit')(value)) {
        return [lit(typeof value.value === 'string' && info.literals.includes(value.value))]
      }
      throw unsupported(
        'a text literal containing U+FFFD cannot distinguish lone surrogates in the solver',
      )
    }
    return [call(inOp, value, lit(info.literals))]
  }
  const fits = [
    ...bound(gteOp, info.min),
    ...bound(lteOp, info.max),
    ...bound(gtOp, info.exclusiveMin),
    ...bound(ltOp, info.exclusiveMax),
    ...(info.sort === 'text' ? textFits(info, value) : []),
    ...literalGoals(),
  ]
  return guardNull(info, value, shape, fits)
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
    Path: path => storedAt(shape, path)?.ast === info.ast,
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
  const fits = membersDroppingChecks(info.ast)
    .filter(member => sayable(member, kind, value))
    .flatMap(fitsMember)
  if (fits.length === 0) throw undecided
  const some = fits.reduce((any, fit) => call(orOp, any, fit))
  return [info.flags.length > 0 ? call(orOp, call(isNullOp, value), some) : some]
}
