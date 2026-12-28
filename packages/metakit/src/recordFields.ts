/**
 * The fields and values of a record written whole (`rec.make`), read by
 * `Rec.*` and by `Transition.insert`, which reads an element's key from it. Its
 * list names the fields given a value and, after those and each in a list of its
 * own, the declared ones given none, so that a write can leave those out and
 * every other reader has them as null.
 * A leaf: it imports only the node types, so a page that writes a list loads
 * no record reader.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from './node.js'

/** The insert guard and its recognizer must project the same storage field. */
export const insertField = (record: Node.PathNode, key: string): Node.PathNode =>
  Node.Path({
    segments: [...record.segments, key],
    ast: Option.none(),
    ...(record.bound === undefined ? {} : { bound: record.bound }),
  })

type FieldNodes = ReadonlyArray<readonly [string, Node.Node]>

const nothing: Node.Node = /* @__PURE__ */ Node.Lit({ value: null })

/** Whether `fields` give the field `name` of Schema `type` a value: `undefined` is none where the key may be left out. */
export const isGiven = (
  fields: Readonly<Record<string, unknown>>,
  name: string,
  type: SchemaAST.AST,
): boolean =>
  Object.hasOwn(fields, name) && (fields[name] !== undefined || !SchemaAST.isOptional(type))

/** One entry of a field list: the name of a field given a value, or, in a list of its own, of a declared one given none. */
export type ListedField = string | readonly [name: string]

const isNamedAlone = (entry: unknown): entry is readonly [string] =>
  Array.isArray(entry) && entry.length === 1 && typeof entry[0] === 'string'

/** How many values follow `spec` where it is a field list: one for each entry but the fields given none, which stand last. */
export const listedCount = (spec: unknown): Option.Option<number> => {
  if (!Array.isArray(spec)) return Option.none()
  const first = spec.findIndex(isNamedAlone)
  const count = first === -1 ? spec.length : first
  return spec.slice(count).every(isNamedAlone) ? Option.some(count) : Option.none()
}

/** Whether each entry of `spec` is one of a field list. */
export const isFieldList = (spec: unknown): spec is ReadonlyArray<ListedField> =>
  Array.isArray(spec) &&
  Option.isSome(listedCount(spec)) &&
  spec.every(entry => typeof entry === 'string' || isNamedAlone(entry))

const listsFields = (
  spec: Node.Node | undefined,
  count: number,
): spec is Node.Lit & { readonly value: ReadonlyArray<ListedField> } =>
  spec !== undefined &&
  Node.$is('Lit')(spec) &&
  isFieldList(spec.value) &&
  Option.contains(listedCount(spec.value), count)

/** The fields `spec` lists with their `values`, null for one given none; none where it is no field list. */
export const listedFields = (
  spec: Node.Node | undefined,
  values: ReadonlyArray<Node.Node>,
): Option.Option<FieldNodes> =>
  listsFields(spec, values.length)
    ? Option.some(
        spec.value.map((entry, index) => [String(entry), values[index] ?? nothing] as const),
      )
    : Option.none()

const isRecordMade = (node: Node.Node): node is Node.Call =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'rec.make'

/** The fields and values of a `rec.make` call, where `node` is one: each declared field, null where it was given nothing. */
export const recordFields = (node: Node.Node): Option.Option<FieldNodes> =>
  isRecordMade(node) ? listedFields(node.args[0], node.args.slice(1)) : Option.none()

/** Those of `recordFields` that were given a value. */
export const givenFields = (node: Node.Node): Option.Option<FieldNodes> =>
  Option.map(recordFields(node), fields =>
    fields.slice(0, isRecordMade(node) ? node.args.length - 1 : 0),
  )

/** The term supplied for a constructed field, using the evaluator's text identity. */
export const givenField = (node: Node.Node, name: PropertyKey): Option.Option<Node.Node> => {
  if (typeof name !== 'string') return Option.none()
  const key = Node.wellFormed(name)
  return Option.flatMap(givenFields(node), fields =>
    Option.fromUndefinedOr(fields.find(([own]) => Node.wellFormed(own) === key)?.[1]),
  )
}

/** The record of `fields`, where each is made of literals alone. */
const literalRecord = (fields: FieldNodes): Option.Option<unknown> =>
  Option.map(
    Option.all(
      fields.map(([name, value]) => Option.map(literalValue(value), held => [name, held] as const)),
    ),
    held => Object.fromEntries(held),
  )

/**
 * What a term made of literals alone gives: a literal an author wrote is a record or a list of them
 * where it left a field out (`ops/writtenBeside.ts`), and a reader that asks what it holds has null there.
 */
export const literalValue = (node: Node.Node): Option.Option<unknown> => {
  if (Node.$is('Lit')(node)) return Option.some(node.value)
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return Option.none()
  if (node.op.id !== 'arr.append') return Option.flatMap(recordFields(node), literalRecord)
  const [list, row, ...values] = node.args
  if (list === undefined || row === undefined) return Option.none()
  const item =
    values.length === 0 && !givesNone(row)
      ? literalValue(row)
      : Option.flatMap(listedFields(row, values), literalRecord)
  return Option.flatMap(literalValue(list), items =>
    Array.isArray(items) ? Option.map(item, last => [...items, last]) : Option.none(),
  )
}

/** The field list of a record given a value for each of `given` and none for each of `leftOut`. */
export const fieldList = (
  given: ReadonlyArray<string>,
  leftOut: ReadonlyArray<string>,
): ReadonlyArray<ListedField> => [...given, ...leftOut.map(name => [name] as const)]

/** Whether `spec` lists a field given no value. */
export const givesNone = (spec: Node.Node | undefined): boolean =>
  spec !== undefined &&
  Node.$is('Lit')(spec) &&
  Array.isArray(spec.value) &&
  spec.value.some(isNamedAlone)

/** Each of the fields `names` given one of `values`, with what a literal there says it holds, by which a member of a place is told. */
export const literalFields = (
  names: ReadonlyArray<string>,
  values: ReadonlyArray<Node.Node>,
): ReadonlyArray<readonly [string, unknown]> =>
  values.map((value, index) => [names[index]!, Node.$is('Lit')(value) ? value.value : undefined])

/** The first operands of a record made of `given`, whose Schema declares `leftOut` too: the list, and the values. */
export const fieldArgs = (
  given: FieldNodes,
  leftOut: ReadonlyArray<string>,
): ReadonlyArray<Node.Node> => [
  Node.Lit({
    value: fieldList(
      given.map(([name]) => name),
      leftOut,
    ),
  }),
  ...given.map(([, value]) => value),
]
