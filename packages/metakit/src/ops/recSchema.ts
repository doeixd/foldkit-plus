/**
 * `Schema.Struct` carrier and AST/Schema unwrapping helpers shared by `Rec`
 * operations (`rec.ts`, `recGet.ts`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'

export type StructSchema = Schema.Struct<Schema.Struct.Fields>

const RecordSchemaKey: unique symbol = Symbol.for('metakit/Rec.schema')

type RecordCarrier = { readonly [RecordSchemaKey]?: StructSchema }

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' || typeof value === 'function') && value !== null

export const isStructSchema = (value: unknown): value is StructSchema =>
  isObjectLike(value) &&
  'fields' in value &&
  typeof (value as { readonly fields: unknown }).fields === 'object' &&
  (value as { readonly fields: unknown }).fields !== null &&
  'mapFields' in value &&
  typeof (value as { readonly mapFields: unknown }).mapFields === 'function'

export const structFromAst = (ast: SchemaAST.Objects): StructSchema =>
  Schema.Struct(
    Object.fromEntries(
      ast.propertySignatures.flatMap(prop =>
        typeof prop.name === 'string' ? [[prop.name, Schema.make(prop.type)] as const] : [],
      ),
    ),
  )

export const asStructSchema = (schema: Schema.Top, ast: SchemaAST.Objects): StructSchema =>
  isStructSchema(schema) ? schema : structFromAst(ast)

const preservesFields = (outer: unknown, inner: unknown): boolean => {
  if (!isObjectLike(outer) || !('ast' in outer) || !isObjectLike(inner) || !('ast' in inner)) {
    return true
  }
  const outerAst = (outer as Schema.Top).ast
  const innerAst = (inner as Schema.Top).ast
  if (!SchemaAST.isObjects(outerAst) || !SchemaAST.isObjects(innerAst)) return true
  if (outerAst.propertySignatures.length !== innerAst.propertySignatures.length) return false
  return outerAst.propertySignatures.every(
    (prop, index) =>
      innerAst.propertySignatures[index]?.name === prop.name &&
      innerAst.propertySignatures[index]?.type === prop.type,
  )
}

export const unwrapSchema = (schema: unknown): unknown => {
  let current = schema
  for (let depth = 0; depth < 8; depth++) {
    if (!isObjectLike(current)) return undefined
    if (isStructSchema(current)) return current
    const obj = current as {
      readonly schema?: unknown
      readonly value?: unknown
      readonly members?: unknown
    }
    if (isObjectLike(obj.schema)) {
      if (!preservesFields(current, obj.schema)) return undefined
      current = obj.schema
      continue
    }
    if (isObjectLike(obj.value)) {
      current = obj.value
      continue
    }
    if (Array.isArray(obj.members)) {
      const members = (obj.members as ReadonlyArray<Schema.Top>).filter(
        member => !SchemaAST.isNull(member.ast) && !SchemaAST.isUndefined(member.ast),
      )
      if (members.length === 1) {
        current = members[0]
        continue
      }
    }
    return undefined
  }
  return undefined
}

export const structFromRoot = (
  root: Schema.Top,
  segments: ReadonlyArray<string>,
): Option.Option<StructSchema> => {
  let current: unknown = root
  for (const segment of segments) {
    const struct = unwrapSchema(current)
    if (!isStructSchema(struct) || !Object.hasOwn(struct.fields, segment)) {
      return Option.none()
    }
    current = struct.fields[segment]
  }
  const final = unwrapSchema(current)
  return isStructSchema(final) ? Option.some(final) : Option.none()
}

export const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return structAstOf(inner.value)
  if (SchemaAST.isObjects(ast)) return Option.some(ast)
  if (!SchemaAST.isUnion(ast)) return Option.none()
  const present = ast.types.filter(
    member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
  )
  return present.length === 1 ? structAstOf(present[0]!) : Option.none()
}

export const withRecordSchema = <Env, A>(expr: Expr<Env, A>, struct: StructSchema): Expr<Env, A> =>
  Object.assign(expr, { [RecordSchemaKey]: struct })

export const carriedSchema = (record: Expr<never, unknown>): StructSchema | undefined =>
  (record as RecordCarrier)[RecordSchemaKey]

/** The `Schema.Struct` carried by a `Rec` expression or a struct `Path`, when known. */
export const schemaOf = (record: Expr<never, unknown>): Option.Option<StructSchema> => {
  const carried = carriedSchema(record)
  if (carried !== undefined) return Option.some(carried)
  if (!Path.isPath(record) || Option.isNone(record.ast)) return Option.none()
  const ast = structAstOf(record.ast.value)
  if (Option.isNone(ast)) return Option.none()
  return Option.orElse(
    Option.flatMap(rootOf(record), root => structFromRoot(root, record.segments)),
    () => Option.some(structFromAst(ast.value)),
  )
}
