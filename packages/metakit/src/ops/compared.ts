/**
 * What the Schemas of a comparison's two sides say of it, asked once, when the
 * term is built: two sides that can never be equal are refused, as is a record
 * that may leave a field out beside a term no Schema describes.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { refuseCollapsedWithin } from '../collapsedWithin.js'
import * as Node from '../node.js'
import { heldAs } from '../pathSchemaLists.js'
import { partsOf } from '../placeParts.js'
import { matchesTag } from '../portable.js'
import { flatUnion } from '../schemaUnion.js'
import { besidePlace, placeOf } from './beside.js'
import type { ExprInput } from './core.js'
import { mayGiveNull, placeOfAst } from './mayGive.js'
import { shapesOf, type Shape } from './shapes.js'

const fieldsOf = (record: SchemaAST.Objects): ReadonlyMap<PropertyKey, SchemaAST.AST> =>
  new Map(record.propertySignatures.map(({ name, type }) => [name, type]))

/** A pair of Schemas being compared: one met again inside itself says nothing new. */
type Within = ReadonlyArray<readonly [SchemaAST.AST, SchemaAST.AST]>

/** Why no value of one Schema can equal a value of the other: none where one can. */
const apart = (a: SchemaAST.AST, b: SchemaAST.AST, within: Within = []): Option.Option<string> => {
  if (a === b || within.some(([left, right]) => left === a && right === b)) return Option.none()
  const pairs = shapesOf(a).flatMap(left => shapesOf(b).map(right => [left, right] as const))
  const reasons = pairs.map(([left, right]) => apartShapes(left, right, [...within, [a, b]]))
  return Option.map(Option.all(reasons), all => all.find(why => why !== '') ?? '')
}

const apartShapes = (a: Shape, b: Shape, within: Within): Option.Option<string> => {
  if (a.kind === 'any' || b.kind === 'any') return Option.none()
  if (a.kind === 'record' && b.kind === 'record') return apartRecords(a.record, b.record, within)
  if (a.kind !== b.kind) return Option.some('')
  if (!('only' in a) || !('only' in b)) return Option.none()
  const differ = Option.exists(Option.all([a.only, b.only]), ([x, y]) => !matchesTag(x, y))
  return differ ? Option.some('') : Option.none()
}

const apartRecords = (
  a: SchemaAST.Objects,
  b: SchemaAST.Objects,
  within: Within,
): Option.Option<string> => {
  if (a.indexSignatures.length > 0 || b.indexSignatures.length > 0) return Option.none()
  const left = fieldsOf(a)
  const right = fieldsOf(b)
  const alone = (one: typeof left, other: typeof left): ReadonlyArray<string> =>
    [...one.keys()].filter(name => !other.has(name)).map(name => JSON.stringify(String(name)))
  const onlyLeft = alone(left, right)
  const onlyRight = alone(right, left)
  if (onlyLeft.length + onlyRight.length > 0) {
    const said = [
      ...(onlyLeft.length > 0 ? [`only the left side has ${onlyLeft.join(', ')}`] : []),
      ...(onlyRight.length > 0 ? [`only the right side has ${onlyRight.join(', ')}`] : []),
    ]
    return Option.some(said.join(' and '))
  }
  for (const [name, type] of left) {
    const why = apart(type, right.get(name)!, within)
    if (Option.isSome(why))
      return Option.some(
        why.value === '' ? `their "${String(name)}" can never be equal` : why.value,
      )
  }
  return Option.none()
}

/** The first field a record of `ast` may leave out, at any depth a Schema declares. */
const mayLeaveOut = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): Option.Option<string> => {
  if (seen.has(ast)) return Option.none()
  const within = new Set([...seen, ast])
  const first = (each: ReadonlyArray<SchemaAST.AST>): Option.Option<string> =>
    Option.firstSomeOf(each.map(inner => mayLeaveOut(inner, within)))
  return Option.firstSomeOf(
    flatUnion(ast)
      .map(heldAs)
      .map(member => {
        const parts = partsOf(member)
        if (parts.kind === 'none') return Option.none()
        if (parts.kind === 'option') return mayLeaveOut(parts.inner, within)
        if (parts.kind === 'set') return mayLeaveOut(parts.element, within)
        if (parts.kind === 'list') return first([...parts.list.elements, ...parts.list.rest])
        const { record } = parts
        const left = record.propertySignatures.find(({ type }) => absenceOf(type).forms.omitted)
        return left !== undefined
          ? Option.some(String(left.name))
          : first([
              ...record.propertySignatures.map(({ type }) => type),
              ...record.indexSignatures.map(({ type }) => type),
            ])
      }),
  )
}

/** The term inside `node` whose value no Schema describes, and that `node` may give or give a part of. */
const undescribed = (node: Node.Node): Option.Option<string> => {
  const any = (nodes: ReadonlyArray<Node.Node>): Option.Option<string> =>
    Option.firstSomeOf(nodes.map(undescribed))
  return Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: ({ name }) => Option.some(`the opaque term "${name}"`),
    Path: ({ ast, segments }) =>
      Option.isSome(ast) ? Option.none() : Option.some(`the path "${segments.join('.')}"`),
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? op.result === undefined
          ? Option.some(`the operation "${op.id}"`)
          : Option.none()
        : op.id === 'null.coalesce'
          ? any(args)
          : op.returns === 'operand' && args.length > 0
            ? undescribed(args[0]!)
            : Option.none(),
    If: ({ then, otherwise }) => any([then, otherwise]),
    Match: ({ cases, otherwise }) =>
      any([...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]),
    Rows: () => Option.none(),
  })
}

const refuseUndescribed = (
  declared: Option.Option<SchemaAST.AST>,
  beside: Node.Node,
  at: string,
): void => {
  if (Option.isNone(declared)) return
  const term = undescribed(beside)
  if (Option.isNone(term)) return
  const field = mayLeaveOut(declared.value)
  if (Option.isSome(field))
    throw new Error(
      `[metakit] ${at}: a record that may leave out "${field.value}" is beside ${term.value}, which has no Schema to say what it leaves out; give that term a Schema`,
    )
}

/**
 * The two operands of the comparison `at`, each literal written whole as the
 * other side declares it. Throws where no value of one side can equal one of the
 * other, and where nothing says what one side leaves out.
 */
export const compared = (
  left: ExprInput<never, unknown>,
  right: ExprInput<never, unknown>,
  at: string,
): readonly [Node.Node, Node.Node] => {
  const [a, b] = [placeOf(left), placeOf(right)]
  // Beside null the whole value is asked for, not what is inside it.
  if (left !== null && right !== null)
    for (const place of [a, b]) if (Option.isSome(place)) refuseCollapsedWithin(place.value, at)
  const nodes = [besidePlace(b, left, at), besidePlace(a, right, at)] as const
  const why = Option.flatMap(Option.all([a, b]), ([x, y]) => apart(x, y))
  // Two scalars that differ have no field to name: that comparison is the types' to refuse.
  // Two sides that may each give nothing are equal where both do, whatever their Schemas say.
  if (
    Option.isSome(why) &&
    why.value !== '' &&
    !nodes.every(mayGiveNull({ place: path => placeOfAst(path.ast) }))
  )
    throw new Error(
      `[metakit] ${at}: the two sides can never be equal: ${why.value}; compare a Rec.pick of the fields both have`,
    )
  if (Option.isNone(a)) refuseUndescribed(b, nodes[0], at)
  if (Option.isNone(b)) refuseUndescribed(a, nodes[1], at)
  return nodes
}
