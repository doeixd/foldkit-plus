/**
 * `Schema.Struct` carrier and AST/Schema unwrapping helpers shared by `Rec`
 * operations (`rec.ts`, `recGet.ts`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { nodeOf, carriedRecords, wrapOver } from './core.js'
import type * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'
import { astOfNode, knownIn, structAstOf } from './termAst.js'

export type StructSchema = Schema.Struct<Schema.Struct.Fields>

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' || typeof value === 'function') && value !== null

const isStructSchema = (value: unknown): value is StructSchema =>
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

export const unwrapSchema = (schema: unknown): StructSchema | undefined => {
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
    if (struct === undefined || !Object.hasOwn(struct.fields, segment)) {
      return Option.none()
    }
    current = struct.fields[segment]
  }
  return Option.fromUndefinedOr(unwrapSchema(current))
}

/** `expr`, known by `struct`, still carrying what it carried for the nodes inside it. */
export const withRecordSchema = <Env, A>(expr: Expr<Env, A>, struct: StructSchema): Expr<Env, A> =>
  wrapOver(nodeOf(expr), [expr], struct)

/** The Schema `record` carries for the node `ast` was read of: the one it was given, or one made of their join. */
const schemaFor = (
  record: Expr<never, unknown>,
  target: Node.Node,
  ast: SchemaAST.Objects,
): StructSchema =>
  carriedRecords(record).find(([node, schema]) => node === target && schema.ast === ast)?.[1] ??
  structFromAst(ast)

export const carriedSchema = (record: Expr<never, unknown>): StructSchema | undefined => {
  const node = nodeOf(record)
  const known = knownIn(record)(node)
  return known === undefined ? undefined : schemaFor(record, node, known)
}

/** The `Schema.Struct` carried by a `Rec` expression or a struct-yielding expression, when known. */
export const schemaOf = (record: Expr<never, unknown>): Option.Option<StructSchema> => {
  const known = knownIn(record)
  const node = nodeOf(record)
  const carried = known(node)
  if (carried !== undefined) return Option.some(schemaFor(record, node, carried))
  if (Path.isPath(record)) {
    const declared = Path.astOf(record)
    if (Option.isSome(declared)) {
      const ast = structAstOf(declared.value)
      if (Option.isNone(ast)) return Option.none()
      return Option.orElse(
        Option.flatMap(rootOf(record), root => structFromRoot(root, Path.segmentsOf(record))),
        () => Option.some(structFromAst(ast.value)),
      )
    }
  }
  return Option.flatMap(astOfNode(node, known), ast => Option.map(structAstOf(ast), structFromAst))
}
