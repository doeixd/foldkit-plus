/**
 * Whether a term of `AbstractState` has a value, and whether it holds no
 * text with a NUL: two of its methods, whose bodies are kept here to keep
 * each file reviewable, as `entail.ts` keeps others.
 */
import { Match, Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import * as Path from '../path.js'
import { isFiniteNumber, isText, present } from '../schemaAdmits.js'
import { countBounds, refusesNothing } from './lists.js'
import { resolveMatchArm } from './matches.js'
import { abstractOf } from './rowOf.js'
import type { AbstractState } from './state.js'
import { isRead } from './support.js'

/** Whether `node` evaluates only to a boolean (or null/refusal). */
export const isBooleanNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'boolean',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'boolean' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'boolean'))),
      ),
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && op.returns === 'boolean') ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isBooleanNode(state, arg))),
    If: ({ then, otherwise }) => isBooleanNode(state, then) && isBooleanNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isBooleanNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isBooleanNode(state, arm) }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'any' || id === 'every',
  })

/** Whether `node` evaluates only to text (or null/refusal). */
export const isTextNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'string',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'text' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'string'))),
      ),
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && op.returns === 'text') ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isTextNode(state, arg))),
    If: ({ then, otherwise }) => isTextNode(state, then) && isTextNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isTextNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isTextNode(state, arm) }),
    Opaque: () => false,
    Rows: () => false,
  })

/**
 * Whether `node` is known to evaluate to a value: not null (so no nullable
 * or absent operand reaches it), not refused, and not NaN.
 */
export function hasValue(this: AbstractState, node: Node.Node): boolean {
  if (this.valued.has(Node.key(node))) return true
  return Node.$match(node, {
    Lit: ({ value }) =>
      value !== null &&
      value !== undefined &&
      !Node.isRefusal(value) &&
      (typeof value !== 'number' || Number.isFinite(value)),
    Path: path =>
      this.nullFacts.get(Node.key(path)) === false &&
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
        const evaluatedWrite = this.writtenWrites.has(Node.key(branch))
        const condValued =
          (isBooleanNode(this, branch.cond) && this.hasValue(branch.cond)) ||
          (evaluatedWrite &&
            Node.$is('Rows')(branch.cond) &&
            (branch.cond.fold.id === 'any' || branch.cond.fold.id === 'every') &&
            this.hasValue(Node.rowsSource(branch.cond.over)))
        if (!condValued) return false
        if (evaluatedWrite) return true
        if (!Node.$is('Call')(branch.otherwise)) return false
        const keyed = Option.exists(this.fieldOf(branch.then), info =>
          present(info.ast).some(member => Option.isSome(Path.keyedListOf(member))),
        )
        return !keyed && branch.otherwise.args.slice(1).every(arg => this.notRefused(arg))
      }
      const settled = (arg: Node.Node): boolean => isRead(arg) || this.hasValue(arg)
      const row = abstractOf(call.op, this)
      if (row.unportable && !call.args.every(arg => this.portable(arg))) return false
      if (refusesNaN.has(call.op.id) && !call.args.every(arg => notNaN.call(this, arg)))
        return false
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
    // A count of a list that has one, whose test can refuse for no element, is a number.
    Rows: rows =>
      rows.fold.id === 'count' &&
      this.hasValue(Node.rowsSource(rows.over)) &&
      Option.match(rows.where, { onNone: () => true, onSome: refusesNothing }),
  })
}

/** The predicates that refuse NaN, in either operand, besides refusing a refused one. */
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

/** Whether every value of `ast` (recursing into structs and arrays) is free of NaN. */
const astNotNaN = (ast: SchemaAST.AST): boolean =>
  present(ast).every(
    member =>
      SchemaAST.isBoolean(member) ||
      SchemaAST.isString(member) ||
      isFiniteNumber(member) ||
      (SchemaAST.isLiteral(member) && !Number.isNaN(member.literal)) ||
      (SchemaAST.isObjects(member) &&
        member.indexSignatures.length === 0 &&
        member.propertySignatures.every(prop => astNotNaN(prop.type))) ||
      (SchemaAST.isArrays(member) &&
        member.elements.every(astNotNaN) &&
        member.rest.every(astNotNaN)),
  )

/** Whether every value of `ast` (recursing into structs and arrays) holds no NUL text. */
const astPortable = (ast: SchemaAST.AST): boolean =>
  present(ast).every(
    member =>
      SchemaAST.isNumber(member) ||
      SchemaAST.isBoolean(member) ||
      isText(member) ||
      (SchemaAST.isLiteral(member) && !Node.holdsNul([member.literal])) ||
      (SchemaAST.isObjects(member) &&
        member.indexSignatures.length === 0 &&
        member.propertySignatures.every(prop => astPortable(prop.type))) ||
      (SchemaAST.isArrays(member) &&
        member.elements.every(astPortable) &&
        member.rest.every(astPortable)),
  )

/** Whether `node` is never NaN: not a number, a finite one, or what an operation gave. */
export function notNaN(this: AbstractState, node: Node.Node): boolean {
  return Node.$match(node, {
    Lit: ({ value }) => Node.refusedForEquality('eq.is', value)?.reason !== 'non-finite',
    Path: path =>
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
        return Number.isFinite(iv.lo) || Number.isFinite(iv.hi)
      }),
    // A number an operation gives is finite or refused (asked of separately); `coalesce` gives an operand,
    // while `rec.get` and `arr.at` extract from a container that may hold NaN.
    Call: ({ op, args }) =>
      !Node.isForeign(op) && (op.id === 'rec.get' || op.id === 'arr.at')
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
  if (isRead(node) || this.hasValue(node) || this.unrefused.has(Node.key(node))) return true
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return false
  const row = abstractOf(node.op, this)
  return (
    row._tag === 'Predicate' &&
    node.args.every(arg => this.notRefused(arg)) &&
    (!row.unportable || node.args.every(arg => this.portable(arg))) &&
    (!refusesNaN.has(node.op.id) || node.args.every(arg => notNaN.call(this, arg)))
  )
}

/**
 * Whether `node` holds no text with a NUL character, which a text or
 * equality operation refuses: a number, a boolean, a literal of none, a
 * value an operation gave (one that takes text refuses a NUL), or a term
 * such an operation took without refusing.
 */
export function portable(this: AbstractState, node: Node.Node): boolean {
  if (this.portableKeys.has(Node.key(node))) return true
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
      !Node.isForeign(op) && (op.id === 'rec.get' || op.id === 'arr.at')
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
