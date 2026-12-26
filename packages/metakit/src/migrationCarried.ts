/**
 * Which places of a migration's term are a read of its environment, unchanged:
 * a field `Migration.carry` or `Rec.make` gives a path, at any depth and under
 * a condition, and the whole term where it is a path. Read from the term
 * itself, so no constructor has to say it. Each is a value a person's data
 * already held, whose form of absence the migration keeps (`loweredForms.ts`).
 */
import { Option, SchemaAST } from 'effect'
import type { CarriedPlace } from './loweredForms.js'
import * as Node from './node.js'
import { appendOp } from './ops/arrOps.js'
import { getOp, makeOp, memberOfRecord } from './ops/rec.js'
import { keyedListOf } from './pathSchema.js'
import { recordFields } from './recordFields.js'
import { membersDroppingChecks } from './absenceShape.js'
import { agreedHoldPlan, describeHoldPlan } from './writeHolds.js'
import type { WriteHolds } from './writeHoldRun.js'
import { writePlanOf, type CompiledHold } from './writeHoldsOf.js'
import { insideOf } from './writeHoldsShape.js'
import { declaredAt } from './indexSignatures.js'

/** A carried place, with the Schema of where it goes, which a lowering prints its plan from. */
export interface Carried extends CarriedPlace<WriteHolds> {
  readonly ast: SchemaAST.AST
}

/** The carried places of a term, and the term that gives their `CarriedMark`. */
export interface CarriedPlaces {
  readonly marks: Node.Node
  readonly places: ReadonlyArray<Carried>
}

const nullLit: Node.Node = Node.Lit({ value: null })

const record = (fields: ReadonlyArray<readonly [string, Node.Node]>): Node.Node =>
  Node.Call({
    op: makeOp,
    args: [
      Node.Lit({ value: fields.map(([name]) => [name, false]) }),
      ...fields.map(([, value]) => value),
    ],
  })

/** Where in the environment `node` is read from, if it is a read and nothing else. */
const sourceOf = (node: Node.Node): Option.Option<ReadonlyArray<string>> => {
  if (Node.$is('Path')(node)) {
    return node.bound === undefined && node.segments.length > 0
      ? Option.some(node.segments)
      : Option.none()
  }
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== getOp.id) {
    return Option.none()
  }
  const [from, key] = node.args
  if (from === undefined || key === undefined || !Node.$is('Lit')(key)) return Option.none()
  const { value } = key
  return typeof value === 'string'
    ? Option.map(sourceOf(from), segments => [...segments, value])
    : Option.none()
}

/** The items of a list built one position at a time (`Arr.make`'s chain of appends to the empty list). */
const itemsOf = (node: Node.Node): Option.Option<ReadonlyArray<Node.Node>> => {
  const items: Array<Node.Node> = []
  let at = node
  while (Node.$is('Call')(at) && !Node.isForeign(at.op) && at.op.id === appendOp.id) {
    const [list, item, ...fields] = at.args
    if (list === undefined || item === undefined || fields.length > 0) return Option.none()
    items.unshift(item)
    at = list
  }
  return Node.$is('Lit')(at) && Array.isArray(at.value) && at.value.length === 0
    ? Option.some(items)
    : Option.none()
}

/** Whether a place of `described` admits two forms of absence: with one, a write has no form to choose. */
const choosesForm = (described: unknown): boolean => {
  if (Array.isArray(described)) return described.some(choosesForm)
  if (typeof described !== 'object' || described === null) return false
  const { forms } = described as { readonly forms?: unknown }
  return (Array.isArray(forms) && forms.length > 1) || Object.values(described).some(choosesForm)
}

/** The carried places of `term`, whose value goes to a place of `target`; none where it carries nothing whose form could change. */
export const carriedPlaces = (
  term: Node.Node,
  target: SchemaAST.AST,
): Option.Option<CarriedPlaces> => {
  const places: Array<Carried> = []

  /** The marks of the parts of a record or list, each with the Schema of its place where one is declared. */
  const inRecord = (
    parts: ReadonlyArray<readonly [string, Option.Option<Node.Node>]>,
  ): Option.Option<Node.Node> => {
    const inside = parts.flatMap(([name, mark]) => {
      return Option.isNone(mark) ? [] : [[name, mark.value] as const]
    })
    return inside.length === 0 ? Option.none() : Option.some(record([['record', record(inside)]]))
  }

  // Outer absence belongs to the joint writer. For nested fields, the writer
  // requires all declared inner plans to agree, so walk the one it chose.
  const fieldMark = (
    struct: SchemaAST.Objects,
    key: string,
    node: Node.Node,
  ): Option.Option<Node.Node> => {
    const declared = declaredAt(struct, key)
    const first = declared[0]
    if (first === undefined) return Option.none()
    if (declared.length === 1) return marked(node, first.type)
    const together = writePlanOf(struct, [key])
    if (Option.isNone(together)) return Option.none()
    const inner = insideOf(together.value.plan)
    if (Option.isNone(inner)) return marked(node, first.type, together.value)
    for (const { type } of declared) {
      const alone = Option.flatMap(writePlanOf(type, []), ({ plan }) => insideOf(plan))
      if (Option.isSome(agreedHoldPlan([inner, alone]))) return marked(node, type, together.value)
    }
    throw new Error(`[metakit] Migration: no declaration describes the inner plan of "${key}"`)
  }

  const marked = (
    node: Node.Node,
    ast: SchemaAST.AST,
    joint?: CompiledHold,
  ): Option.Option<Node.Node> => {
    const segments = sourceOf(node)
    if (Option.isSome(segments)) {
      const plan = joint === undefined ? writePlanOf(ast, []) : Option.some(joint)
      if (Option.isNone(plan) || !choosesForm(describeHoldPlan(plan.value.plan))) {
        return Option.none()
      }
      places.push({ segments: segments.value, plan: plan.value.writeHolds, ast })
      return Option.some(
        record([
          ['leaf', Node.Lit({ value: places.length - 1 })],
          ['value', node],
        ]),
      )
    }
    const items = itemsOf(node)
    if (Option.isSome(items) && items.value.length > 0) {
      const lists = membersDroppingChecks(ast).flatMap(member =>
        SchemaAST.isArrays(member)
          ? [member]
          : Option.toArray(keyedListOf(member)).map(({ list }) => list),
      )
      if (lists.length !== 1) return Option.none()
      const { elements, rest } = lists[0]!
      return inRecord(
        items.value.map((item, at) => {
          const type = elements[at] ?? rest[0]
          return [String(at), type === undefined ? Option.none() : marked(item, type)] as const
        }),
      )
    }
    const fields = recordFields(node)
    if (Option.isSome(fields)) {
      const structs = membersDroppingChecks(ast).filter(SchemaAST.isObjects)
      const struct =
        structs.length === 1 ? Option.some(structs[0]!) : memberOfRecord(structs, fields.value)
      if (Option.isNone(struct)) return Option.none()
      const target = struct.value
      return inRecord(
        fields.value.map(([name, value]) => [name, fieldMark(target, name, value)] as const),
      )
    }
    if (Node.$is('If')(node)) {
      const then = marked(node.then, ast, joint)
      const otherwise = marked(node.otherwise, ast, joint)
      return Option.isNone(then) && Option.isNone(otherwise)
        ? Option.none()
        : Option.some(
            Node.If({
              cond: node.cond,
              then: Option.getOrElse(then, () => nullLit),
              otherwise: Option.getOrElse(otherwise, () => nullLit),
            }),
          )
    }
    if (Node.$is('Match')(node)) {
      const cases = node.cases.map(([value, body]) => [value, marked(body, ast, joint)] as const)
      const otherwise = Option.map(node.otherwise, body => marked(body, ast, joint))
      if (
        cases.every(([, mark]) => Option.isNone(mark)) &&
        Option.isNone(Option.flatten(otherwise))
      ) {
        return Option.none()
      }
      const orNull = Option.getOrElse(() => nullLit)
      return Option.some(
        Node.Match({
          on: node.on,
          cases: cases.map(([value, mark]) => [value, orNull(mark)] as const),
          otherwise: Option.map(otherwise, orNull),
        }),
      )
    }
    return Option.none()
  }

  return Option.map(marked(term, target), marks => ({ marks, places }))
}
