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
import { getOp, makeOp, memberOfRecord } from './ops/rec.js'
import { recordFields } from './recordFields.js'
import { present } from './schemaAdmits.js'
import { describeHoldPlan } from './writeHolds.js'
import type { WriteHolds } from './writeHoldRun.js'
import { writePlanOf } from './writeHoldsOf.js'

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

  const marked = (node: Node.Node, ast: SchemaAST.AST): Option.Option<Node.Node> => {
    const segments = sourceOf(node)
    if (Option.isSome(segments)) {
      const plan = writePlanOf(ast, [])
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
    const fields = recordFields(node)
    if (Option.isSome(fields)) {
      const structs = present(ast).filter(SchemaAST.isObjects)
      const struct =
        structs.length === 1 ? Option.some(structs[0]!) : memberOfRecord(structs, fields.value)
      if (Option.isNone(struct)) return Option.none()
      const types = new Map(struct.value.propertySignatures.map(prop => [prop.name, prop.type]))
      const inside = fields.value.flatMap(([name, value]) => {
        const type = types.get(name)
        const mark = type === undefined ? Option.none() : marked(value, type)
        return Option.isNone(mark) ? [] : [[name, mark.value] as const]
      })
      return inside.length === 0 ? Option.none() : Option.some(record([['record', record(inside)]]))
    }
    if (Node.$is('If')(node)) {
      const then = marked(node.then, ast)
      const otherwise = marked(node.otherwise, ast)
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
      const cases = node.cases.map(([value, body]) => [value, marked(body, ast)] as const)
      const otherwise = Option.map(node.otherwise, body => marked(body, ast))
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
