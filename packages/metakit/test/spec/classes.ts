/** What §6 can reconstruct from one declared class and detached fields. */
import { Effect, Exit, Option, Schema, SchemaAST } from 'effect'
import { NotSpecified } from './values.js'

/** A declaration with a struct parameter alone need not have a class maker. */
export const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  if (!SchemaAST.isDeclaration(ast) || ast.typeParameters.length !== 1) return Option.none()
  const maker = Object.getOwnPropertyDescriptor(ast.annotations ?? {}, '~constructor')
  if (typeof maker?.value !== 'function') return Option.none()
  const fields = SchemaAST.toType(ast.typeParameters[0]!)
  return SchemaAST.isObjects(fields) ? Option.some(fields) : Option.none()
}

export class ClassMismatch {
  constructor(
    readonly kind:
      | 'a class instance with an undeclared prototype'
      | 'a class whose maker changes its fields',
  ) {}
}

/** Effect parses the detached fields into a fresh constructor argument. */
export const rebuildClass = (
  declaration: SchemaAST.AST,
  prototype: object,
  fields: object,
): object => {
  const schema = Schema.make<Schema.Top>(declaration)
  // The Option adapter throws on constructor defects. Neither kind of failure
  // establishes the step's refusal path.
  const made = Effect.runSyncExit(schema.makeEffect(fields))
  if (Exit.isFailure(made) || typeof made.value !== 'object' || made.value === null)
    throw new NotSpecified('failed class construction')
  const result = made.value
  if (Object.getPrototypeOf(result) !== prototype)
    throw new ClassMismatch('a class instance with an undeclared prototype')
  const keys = Reflect.ownKeys(fields)
  const preserved = (key: PropertyKey) => {
    const actual = Object.getOwnPropertyDescriptor(result, key)
    return (
      actual?.enumerable &&
      Object.hasOwn(actual, 'value') &&
      Object.is(actual.value, Object.getOwnPropertyDescriptor(fields, key)?.value)
    )
  }
  if (Reflect.ownKeys(result).length !== keys.length || !keys.every(preserved))
    throw new ClassMismatch('a class whose maker changes its fields')
  return result
}
