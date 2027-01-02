/** What the Schema of an operation's argument or result says of its values: their kind, and the check a call runs. */
import { Result, Schema, SchemaAST } from 'effect'
import type * as Node from './node.js'

/**
 * What a result is, read from the top of its Schema: a number, a boolean or text,
 * or a union of one of those with null. Anything else is a record, which
 * `Operation.validate` checks is one an operation may give.
 */
export const valueKind = (ast: SchemaAST.AST): Node.ValueKind | undefined => {
  if (SchemaAST.isNumber(ast)) return 'number'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isLiteral(ast)) {
    if (typeof ast.literal === 'number') return 'number'
    if (typeof ast.literal === 'boolean') return 'boolean'
    if (typeof ast.literal === 'string') return 'text'
  }
  if (SchemaAST.isUnion(ast) && ast.types.length > 0) {
    const nonNull = ast.types.filter(member => !SchemaAST.isNull(member))
    if (nonNull.length === 0) return undefined
    const first = valueKind(nonNull[0]!)
    if (first !== undefined && nonNull.every(member => valueKind(member) === first)) {
      return first
    }
  }
  return undefined
}

/** The run-time check of one Schema: Effect's guard, and Effect's issue for a value it refuses. */
export const checkOf = (schema: Schema.Top): Node.ForeignSchemaCheck => {
  const decode = Schema.decodeUnknownResult(Schema.toType(schema))
  const admit = (value: unknown) => {
    const result = decode(value)
    return Result.isFailure(result)
      ? Result.fail(result.failure.message)
      : Result.succeed(undefined)
  }
  return {
    ast: schema.ast,
    admit,
    is: value => Result.isSuccess(admit(value)),
    issue: value =>
      Result.match(admit(value), { onFailure: message => message, onSuccess: () => 'admitted' }),
  }
}
