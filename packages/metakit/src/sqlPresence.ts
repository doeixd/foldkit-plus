/**
 * How a flattened row tells that a struct holds no value: it keeps no column
 * for the struct itself, only its fields' columns, so a field that is never
 * null where the struct holds a value stands in for it.
 */
import { Option, Result, SchemaAST } from 'effect'
import * as Node from './node.js'
import { present } from './ops/kind.js'
import * as Path from './path.js'
import { unsupported, type SqlUnsupportedError } from './sqlPieces.js'

export const mayHoldNoValue = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isOptional(ast) ||
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(mayHoldNoValue))

/** The fields of the one struct `ast` is, beside null and absence. */
export const fieldsOf = (
  ast: SchemaAST.AST,
): Option.Option<ReadonlyArray<SchemaAST.PropertySignature>> => {
  const members = present(ast)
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
): Option.Option<ReadonlyArray<string>> =>
  Option.flatMap(fieldsOf(ast), fields => {
    for (const field of fields) {
      if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue
      if (Option.isSome(Path.optionInner(field.type))) continue
      const segments = [...at, field.name]
      if (Option.isNone(fieldsOf(field.type))) return Option.some(segments)
      const inner = presence(field.type, segments)
      if (Option.isSome(inner)) return inner
    }
    return Option.none()
  })

/**
 * What `isNull` reads of `node`: a struct's presence column where `node` reads
 * a struct, since the row has no column of the struct; `node` itself otherwise.
 */
export const nullTestOf = (node: Node.Node): Result.Result<Node.Node, SqlUnsupportedError> => {
  if (!Node.$is('Path')(node) || Option.isNone(node.ast)) return Result.succeed(node)
  const ast = node.ast.value
  if (Option.isSome(Path.optionInner(ast)) || Option.isNone(fieldsOf(ast))) {
    return Result.succeed(node)
  }
  return Option.match(presence(ast, node.segments), {
    onNone: () =>
      unsupported(
        `whether "${Path.format(node.segments)}" holds no value: no field under it says when it holds no value`,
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
