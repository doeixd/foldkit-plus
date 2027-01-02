/**
 * Whether a term of `AbstractState` has a value, and whether it holds no
 * text with a NUL: two of its methods, whose bodies are kept here to keep
 * each file reviewable, as `entail.ts` keeps others.
 */
import { Match, Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import * as Path from '../path.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isText } from '../schemaAdmits.js'
import { countBounds, refusesNothing } from './lists.js'
import { resolveMatchArm } from './matches.js'
import { abstractOf } from './rowOf.js'
import type { AbstractState } from './state.js'
import { isBooleanNode, isListNode, isRead } from './support.js'

/**
 * Whether `node` is known to evaluate to a value: not null (so no nullable
 * or absent operand reaches it), not refused, and not NaN.
 */
export function hasValue(this: AbstractState, node: Node.Node): boolean {
  if (this.valued.has(this.factKey(node))) return true
  return Node.$match(node, {
    Lit: ({ value }) =>
      value !== null &&
      value !== undefined &&
      !Node.isRefusal(value) &&
      (typeof value !== 'number' || Number.isFinite(value)),
    Path: path =>
      Option.contains(this.nullness(path), false) &&
      Option.match(this.fieldOf(path), {
        onNone: () => true,
        onSome: info => info.kind !== 'number' || info.finite,
      }),
    Call: call => {
      // An insert's list has a value only where its base list has one, its condition is a non-null
      // boolean, and the appended elements cannot refuse (or the `If` was an evaluated transition write).
      const inserted = Option.filter(countBounds(call), bounds => bounds.kind === 'inserted')
      if (Option.isSome(inserted)) {
        const branch = call.args[0]!
        if (!Node.$is('If')(branch) || !this.hasValue(inserted.value.base)) return false
        const evaluatedWrite = this.writtenWrites.has(Node.termKey(branch))
        const isInsertCondValued = (cond: Node.Node): boolean => {
          if (isBooleanNode(this, cond) && this.hasValue(cond)) return true
          if (!evaluatedWrite) return false
          if (
            Node.$is('Rows')(cond) &&
            (cond.fold.id === 'any' || cond.fold.id === 'every') &&
            Node.RowsOver.$is('List')(cond.over) &&
            this.hasValue(cond.over.list)
          ) {
            return true
          }
          if (Node.$is('Call')(cond) && !Node.isForeign(cond.op)) {
            if (cond.op.id === 'eq.is') return true
            if (cond.op.id === 'bool.and') return cond.args.every(isInsertCondValued)
          }
          return false
        }
        const condValued = isInsertCondValued(branch.cond)
        if (!condValued) return false
        if (evaluatedWrite) return true
        if (!Node.$is('Call')(branch.otherwise)) return false
        const keyed = Option.exists(this.fieldOf(branch.then), info =>
          membersDroppingChecks(info.ast).some(member => Option.isSome(Path.keyedListOf(member))),
        )
        return !keyed && branch.otherwise.args.slice(1).every(arg => this.notRefused(arg))
      }
      const settled = (arg: Node.Node): boolean => isRead(this, arg) || this.hasValue(arg)
      const row = abstractOf(call.op, this)
      if (refusesNul(call.op) && !call.args.every(arg => this.portable(arg))) return false
      if (refusesNaN.has(call.op.id) && !call.args.every(arg => notNaN.call(this, arg)))
        return false
      if (row.operandsFit !== undefined && !row.operandsFit(call.args, this)) return false
      if (row.valued !== undefined) return row.valued(call.args, this)
      if (call.op.nulls === 'strict') {
        return call.args.every(arg => this.hasValue(arg)) && this.inRange(call)
      }
      return Match.valueTags(row, {
        Term: () => false,
        Value: () => false,
        Predicate: ({ neverNull }) =>
          call.args.every(arg => (neverNull ? settled(arg) : this.hasValue(arg))),
      })
    },
    If: ({ cond, then, otherwise }) =>
      isBooleanNode(this, cond) &&
      this.hasValue(cond) &&
      this.hasValue(then) &&
      this.hasValue(otherwise),
    Match: match =>
      Option.match(this.scrutinized(match.on), {
        onNone: () => false,
        onSome: values =>
          values.every(value =>
            Option.match(resolveMatchArm(match, value), {
              onNone: () => false,
              onSome: arm => this.hasValue(arm),
            }),
          ),
      }),
    Opaque: () => false,
    // A count of a proven list that has a value, whose test can refuse for no element, is a number.
    // A `Related` slot may be absent or partial (`whole: false`), so it is never guaranteed valued.
    Rows: rows =>
      rows.fold.id === 'count' &&
      Node.RowsOver.$is('List')(rows.over) &&
      isListNode(this, rows.over.list) &&
      this.hasValue(rows.over.list) &&
      Option.match(rows.where, { onNone: () => true, onSome: refusesNothing }),
  })
}

/** Whether `op` refuses an operand that is text holding a NUL, as its descriptor says; a custom operation is taken to. */
export const refusesNul = (op: Node.AnyOp): boolean => Node.isForeign(op) || op.screens.nul

/**
 * The predicates that refuse NaN, in either operand, besides refusing a refused one. The other operators whose
 * descriptor says so (`screens.nan`) are a number's, whose range is asked apart, or take a list, whose rows no
 * fact here shows free of one: `operator-screens` names each.
 */
export const refusesNaN: ReadonlySet<string> = new Set([
  'ord.lt',
  'ord.lte',
  'ord.gt',
  'ord.gte',
  'eq.is',
  'eq.in',
  'eq.equals',
  'eq.among',
])

/**
 * Whether every value of `ast` (recursing into arrays) is free of NaN. A
 * record never is shown so: its Schema admits keys it does not declare, and,
 * with no required field, an Effect `Option` a read refuses.
 */
const astNotNaN = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).every(
    member =>
      SchemaAST.isBoolean(member) ||
      SchemaAST.isString(member) ||
      isFiniteNumber(member) ||
      (SchemaAST.isLiteral(member) && !Number.isNaN(member.literal)) ||
      (SchemaAST.isArrays(member) &&
        member.elements.every(astNotNaN) &&
        member.rest.every(astNotNaN)),
  )

/** Whether every value of `ast` (recursing into arrays) holds no NUL text; a record never is shown so, as `astNotNaN` says. */
const astPortable = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).every(
    member =>
      SchemaAST.isNumber(member) ||
      SchemaAST.isBoolean(member) ||
      isText(member) ||
      (SchemaAST.isLiteral(member) && !Node.holdsNul([member.literal])) ||
      (SchemaAST.isArrays(member) &&
        member.elements.every(astPortable) &&
        member.rest.every(astPortable)),
  )

/** Whether `node` is never NaN: not a number, a finite one, or what an operation gave. */
export function notNaN(this: AbstractState, node: Node.Node): boolean {
  return Node.$match(node, {
    Lit: ({ value }) => Node.refusedForEquality('eq.is', value)?.reason !== 'non-finite',
    Path: path =>
      this.valued.has(this.factKey(path)) ||
      Option.exists(
        this.fieldOf(path),
        info =>
          info.kind === 'boolean' ||
          info.kind === 'text' ||
          (info.kind === 'struct' && astNotNaN(info.ast)) ||
          (info.kind === 'number' && info.finite) ||
          (info.kind === 'literal' &&
            !Option.exists(info.literals, lits => lits.some(item => Number.isNaN(item)))),
      ) ||
      Option.exists(this.varOf(path), id => {
        const iv = this.zone.intervalOf(id)
        return Number.isFinite(iv.lo)
      }),
    // A number an operation gives is finite or refused (asked of separately); `coalesce` gives an operand,
    // while `rec.get` and `arr.at` extract from a container that may hold NaN.
    Call: ({ op, args }) =>
      !Node.isForeign(op) && (op.id === 'rec.get' || op.id === 'arr.at' || op.id === 'value.as')
        ? false
        : op.returns !== 'operand' || args.every(arg => notNaN.call(this, arg)),
    If: ({ then: thenNode, otherwise }) =>
      notNaN.call(this, thenNode) && notNaN.call(this, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => notNaN.call(this, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => notNaN.call(this, arm) }),
    Opaque: () => false,
    Rows: () => false,
  })
}

/**
 * Whether `node` is known not to be refused, though it may be null: a read,
 * a term with a value, or a predicate over operands of which that is so and
 * that it refuses nothing of (no NUL text where it refuses one, no NaN where
 * it orders or compares numbers). What a refusal is not absorbed by.
 */
export function notRefused(this: AbstractState, node: Node.Node): boolean {
  if (isRead(this, node) || this.hasValue(node) || this.unrefused.has(this.factKey(node)))
    return true
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return false
  const row = abstractOf(node.op, this)
  return (
    row._tag === 'Predicate' &&
    node.args.every(arg => this.notRefused(arg)) &&
    (!refusesNul(node.op) || node.args.every(arg => this.portable(arg))) &&
    (!refusesNaN.has(node.op.id) || node.args.every(arg => notNaN.call(this, arg))) &&
    (row.operandsFit === undefined || row.operandsFit(node.args, this))
  )
}

/**
 * Whether `node` holds no text with a NUL character, which a text or
 * equality operation refuses: a number, a boolean, a literal of none, a
 * value an operation gave (one that takes text refuses a NUL), or a term
 * such an operation took without refusing.
 */
export function portable(this: AbstractState, node: Node.Node): boolean {
  if (this.portableKeys.has(this.factKey(node))) return true
  return Node.$match(node, {
    Lit: ({ value }) => !Node.holdsNul([value]),
    Path: path =>
      Option.match(this.fieldOf(path), {
        onNone: () => false,
        onSome: info =>
          info.kind === 'number' ||
          info.kind === 'boolean' ||
          (info.kind === 'struct' && astPortable(info.ast)) ||
          (info.kind === 'text' && info.nulFree) ||
          (info.kind === 'literal' && !Node.holdsNul(Option.getOrElse(info.literals, () => []))),
      }),
    Call: ({ op, args }) =>
      !Node.isForeign(op) && (op.id === 'rec.get' || op.id === 'arr.at' || op.id === 'value.as')
        ? false
        : op.returns !== 'operand' || args.every(arg => this.portable(arg)),
    If: ({ then, otherwise }) => this.portable(then) && this.portable(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => this.portable(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => this.portable(arm) }),
    Opaque: () => false,
    Rows: ({ fold: { id: fold } }) => fold !== 'find' && fold !== 'keep' && fold !== 'patch',
  })
}
