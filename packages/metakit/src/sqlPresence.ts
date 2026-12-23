/**
 * How a flattened row tells that a struct holds no value: it keeps no column
 * for the struct itself, only its fields' columns, so a field that is never
 * null where the struct holds a value stands in for it.
 */
import { Option, Result, SchemaAST } from 'effect'
import { absenceOf } from './build.js'
import * as Node from './node.js'
import { membersDroppingChecks } from './absenceShape.js'
import * as Path from './path.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { unsupported } from './sqlPieces.js'
import { taggedUnion } from './variantWrite.js'

export const mayHoldNoValue = (ast: SchemaAST.AST): boolean => absenceOf(ast).mayBeAbsent

/** A Schema each of whose values is a value of one of these kinds, never null nor undefined. */
const holdsAValue = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isString(ast) ||
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  SchemaAST.isBigInt(ast) ||
  SchemaAST.isLiteral(ast) ||
  SchemaAST.isTemplateLiteral(ast) ||
  SchemaAST.isEnum(ast) ||
  SchemaAST.isArrays(ast) ||
  SchemaAST.isObjects(ast)

/**
 * Whether a field's column is null only where its struct holds no value: it
 * is marked as never absent, and each of its members is a positive kind.
 * `absenceOf` reads only the forms a Schema marks (null, undefined, a key
 * left out, an `Option`), and `Schema.Unknown`, `Schema.Any` and
 * `Schema.Void` admit null with none of them.
 */
export const witnesses = (ast: SchemaAST.AST): boolean => {
  const { mayBeAbsent, present: members } = absenceOf(ast)
  return !mayBeAbsent && members.every(holdsAValue)
}

/** The fields of the one struct `ast` is, beside null and absence. */
export const fieldsOf = (
  ast: SchemaAST.AST,
): Option.Option<ReadonlyArray<SchemaAST.PropertySignature>> => {
  const members = membersDroppingChecks(ast)
  const [only] = members
  return members.length === 1 && only !== undefined && SchemaAST.isObjects(only)
    ? Option.some(only.propertySignatures)
    : Option.none()
}

/**
 * A column of the struct at `at` that holds a value wherever the struct does:
 * a flattened row keeps no column for the struct itself, so a null struct is
 * told by such a field being null.
 */
export const presence = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<string>> => {
  const fields = fieldsOf(ast)
  if (Option.isNone(fields)) {
    return Option.map(taggedUnion(membersDroppingChecks(ast)), ({ tag }) => [...at, tag])
  }
  for (const field of fields.value) {
    if (typeof field.name !== 'string' || !witnesses(field.type)) continue
    const segments = [...at, field.name]
    if (
      Option.isNone(fieldsOf(field.type)) &&
      !membersDroppingChecks(field.type).some(SchemaAST.isObjects)
    ) {
      return Option.some(segments)
    }
    const inner = presence(field.type, segments)
    if (Option.isSome(inner)) return inner
  }
  return Option.none()
}

/**
 * The columns a flattened row keeps under the struct `fields` at `at`: `all`
 * of them, and `witnesses`, those null only where the struct holds no value.
 * A union of structs under it keeps columns of its own, which `all` leaves out.
 */
export const columnsUnder = (
  fields: ReadonlyArray<SchemaAST.PropertySignature>,
  at: ReadonlyArray<string>,
): {
  readonly all: ReadonlyArray<ReadonlyArray<string>>
  readonly witnesses: ReadonlyArray<ReadonlyArray<string>>
} => {
  const all: Array<ReadonlyArray<string>> = []
  const witnessing: Array<ReadonlyArray<string>> = []
  for (const field of fields) {
    if (typeof field.name !== 'string') continue
    const segments = [...at, field.name]
    const inner = fieldsOf(field.type)
    if (Option.isSome(inner)) {
      const under = columnsUnder(inner.value, segments)
      all.push(...under.all)
      if (witnesses(field.type)) witnessing.push(...under.witnesses)
    } else if (!membersDroppingChecks(field.type).some(SchemaAST.isObjects)) {
      all.push(segments)
      if (witnesses(field.type)) witnessing.push(segments)
    }
  }
  return { all, witnesses: witnessing }
}

/**
 * What `isNull` reads of `node`: a struct's presence column where `node` reads
 * a struct, since the row has no column of the struct; `node` itself otherwise.
 */
export const nullTestOf = (node: Node.Node): Result.Result<Node.Node, LowerUnsupportedError> => {
  if (!Node.$is('Path')(node) || Option.isNone(node.ast)) return Result.succeed(node)
  const ast = node.ast.value
  if (Option.isNone(fieldsOf(ast)) && !membersDroppingChecks(ast).some(SchemaAST.isObjects)) {
    return Result.succeed(node)
  }
  return Option.match(presence(ast, node.segments), {
    onNone: () =>
      unsupported(
        `whether "${Path.format(node.segments)}" holds no value: no field under it says when it holds no value`,
        node,
      ),
    onSome: segments =>
      Result.succeed(
        Node.Path({
          segments,
          ast: Option.none(),
          ...(node.bound === undefined ? {} : { bound: node.bound }),
        }),
      ),
  })
}
