/** Type-compatibility and source-field helpers for `AbstractState.fits`. */
import { Option, SchemaAST } from 'effect'
import { resultOf } from '../logicalSchema.js'
import * as Node from '../node.js'
import { addOp, mulOp, negOp, subOp } from '../ops/arith.js'
import { divOp, remOp } from '../ops/divRem.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { areSame } from '../schemaSame.js'
import { resolvePlace } from '../pathSchema.js'
import { mayHold } from '../mayHold.js'
import { taggedUnion } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { collectFields, declaredAstAt, pathKey, type FieldInfo } from './fields.js'
import { abstractOf } from './rowOf.js'
import type { AbstractState } from './state.js'
import { show } from './support.js'

/**
 * The operations whose result is finite: each refuses an operand past
 * ±(2^53−1), infinities included, and a result past it where that is an
 * integer, and operands within it give a finite result.
 */
const FINITE_RESULTS: ReadonlySet<Node.Op | Node.ForeignOp> = new Set([
  addOp,
  subOp,
  mulOp,
  negOp,
  divOp,
  remOp,
]) // state: a fixed set read once, never written; a second copy builds the same one

/** Every value of `source`, null aside, is a value of a member of `target`: each is one of them. */
export const membersWithin = (source: SchemaAST.AST, target: SchemaAST.AST): boolean => {
  const targets = membersDroppingChecks(target)
  return membersDroppingChecks(source).every(
    member =>
      targets.includes(member) ||
      (SchemaAST.isObjects(member) &&
        targets.some(target => SchemaAST.isObjects(target) && areSame(member, target))),
  )
}

/** A copy needs the field itself in every arm, not just agreement where it is declared. */
export const copiedFieldOf = (
  fields: ReadonlyMap<string, FieldInfo>,
  segments: ReadonlyArray<string>,
): Pick<FieldInfo, 'segments' | 'absent'> | undefined => {
  const direct = fields.get(pathKey(segments))
  if (direct !== undefined) return direct
  const parent = declaredAstAt(fields, segments.slice(0, -1))
  if (Option.isNone(parent)) return undefined
  const field = resolvePlace(parent.value, segments.slice(-1))
  return field.kind === 'described' && field.explicit && !field.excess
    ? { segments, absent: mayHold(field.raw).heldForms }
    : undefined
}

const variantFieldAst = (
  ast: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  let current = ast
  for (const segment of segments) {
    const members = membersDroppingChecks(current)
    const tagged = members.length > 1 ? taggedUnion(members) : Option.none()
    if (Option.isSome(tagged)) {
      const declared: Array<SchemaAST.AST> = []
      for (const member of tagged.value.members) {
        const prop = member.propertySignatures.find(p => p.name === segment)
        if (prop !== undefined) declared.push(prop.type)
      }
      if (declared.length === 0 || declared.some(other => other !== declared[0])) {
        return Option.none()
      }
      current = declared[0]!
      continue
    }
    if (members.length === 1 && SchemaAST.isObjects(members[0]!)) {
      const prop = members[0]!.propertySignatures.find(p => p.name === segment)
      if (prop === undefined) return Option.none()
      current = prop.type
      continue
    }
    return Option.none()
  }
  return Option.some(current)
}

/** `state.fieldOf(value)`, falling back to a tagged-union variant field whose declaring variants agree on one Schema. */
export const sourceFieldOf = (state: AbstractState, value: Node.Node): Option.Option<FieldInfo> => {
  // A read stored in another form is not the value the field's Schema describes, though it reads as that does.
  if (Node.$is('Path')(value) && !state.reads.of(value).kept) return Option.none()
  const direct = state.fieldOf(value)
  if (Option.isSome(direct) || !Node.$is('Path')(value)) return direct
  for (let i = value.segments.length - 1; i >= 1; i--) {
    const parent = state.fields.get(pathKey(value.segments.slice(0, i)))
    if (parent === undefined) continue
    const found = variantFieldAst(parent.ast, value.segments.slice(i))
    if (Option.isNone(found) || Option.isNone(resultOf(value.forms, found))) return Option.none()
    const local = new Map<string, FieldInfo>()
    collectFields(found.value, value.segments, local, true, true)
    return Option.fromUndefinedOr(local.get(pathKey(value.segments)))
  }
  return Option.none()
}

/**
 * The gap of a number field's type that `value` is not shown to meet: a value
 * not a number, a fraction for an integer, a number that may be infinite for
 * a finite field. None where it meets each, and for a field of another kind.
 */
const numberTypeGap = (
  state: AbstractState,
  value: Node.PathNode | Node.Call,
  info: FieldInfo,
): Option.Option<Verdict.Verdict<never>> => {
  if (info.kind !== 'number') return Option.none()
  const source = sourceFieldOf(state, value)
  const numeric =
    Option.exists(source, s => s.kind === 'number') ||
    (Node.$is('Call')(value) && abstractOf(value.op, state)._tag === 'Term')
  if (!numeric || (info.isInt && !state.isIntNode(value))) {
    return Option.some(
      state.gap(`"${show(value)}" is not known to be what the field takes`, show(value)),
    )
  }
  // An integer is never infinite.
  const finite =
    Option.exists(source, s => s.kind === 'number' && s.finite) ||
    (Node.$is('Call')(value) && FINITE_RESULTS.has(value.op)) ||
    state.isIntNode(value)
  if (info.finite && !finite) {
    return Option.some(
      state.gap(`"${show(value)}" may be infinite, and the field is finite`, show(value)),
    )
  }
  return Option.none()
}

export const typeGap = (
  state: AbstractState,
  value: Node.PathNode | Node.Call,
  info: FieldInfo,
): Option.Option<Verdict.Verdict<never>> => {
  if (info.kind === 'number') return numberTypeGap(state, value, info)
  const source = sourceFieldOf(state, value)
  const sourceKind = Option.match(source, { onNone: () => 'other', onSome: s => s.kind })
  const gap = () =>
    Option.some(state.gap(`"${show(value)}" is not known to be what the field takes`, show(value)))
  switch (info.kind) {
    case 'boolean':
      return sourceKind === 'boolean' || (Node.$is('Call')(value) && value.op.returns === 'boolean')
        ? Option.none()
        : gap()
    case 'text':
      return Option.exists(source, s => membersWithin(s.ast, info.ast)) ||
        sourceKind === 'text' ||
        (Node.$is('Call')(value) && value.op.returns === 'text')
        ? Option.none()
        : gap()
    case 'struct':
      return gap()
    case 'other':
    case 'literal':
      return Option.none()
  }
}
