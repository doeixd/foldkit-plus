/**
 * `Schema.Struct` carrier and AST/Schema unwrapping helpers shared by `Rec`
 * operations (`rec.ts`, `recGet.ts`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { absentWriteOf } from '../absenceShape.js'
import { carriedRecords, wrapOver } from './core.js'
import * as Node from '../node.js'
import type { FieldHoldKey } from '../nodeKey.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'
import { present } from '../schemaAdmits.js'
import { attachFieldHold, type FieldHoldMeta } from '../writeHolds.js'
import { unionAst } from '../schemaJoin.js'
import { writePlanOf } from '../writeHoldsOf.js'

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

export const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const current = unwrapSuspend(ast)
  const inner = Path.optionInner(current)
  if (Option.isSome(inner)) return structAstOf(inner.value)
  if (SchemaAST.isObjects(current)) return Option.some(current)
  if (!SchemaAST.isUnion(current)) return Option.none()
  const nonEmpty = current.types.filter(
    member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
  )
  return nonEmpty.length === 1 ? structAstOf(nonEmpty[0]!) : Option.none()
}

/** The record Schema an expression knows a node inside it by, if it knows one. */
type Known = (node: Node.Node) => StructSchema | undefined

/** What `record` knows each node by: the join of the Schemas it knows it by, none where they do not join. */
const knownIn = (record: Expr<never, unknown>): Known => {
  const carried = carriedRecords(record)
  return node => {
    let found: StructSchema | undefined
    for (const [at, schema] of carried) {
      if (at !== node) continue
      if (found === undefined) {
        found = schema
        continue
      }
      const joined = joinStructAst(found.ast, schema.ast)
      if (Option.isNone(joined)) return undefined
      if (joined.value !== found.ast) found = structFromAst(joined.value)
    }
    return found
  }
}

/** `expr`, known by `struct`, still carrying what it carried for the nodes inside it. */
export const withRecordSchema = <Env, A>(expr: Expr<Env, A>, struct: StructSchema): Expr<Env, A> =>
  wrapOver(expr.node, [expr], struct)

export const carriedSchema = (record: Expr<never, unknown>): StructSchema | undefined =>
  knownIn(record)(record.node)

const elementAstOfArray = (
  ast: SchemaAST.AST,
  index: number | undefined,
): Option.Option<SchemaAST.AST> => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return elementAstOfArray(inner.value, index)
  const arrays = present(ast).filter(SchemaAST.isArrays)
  if (arrays.length !== 1) return Option.none()
  const arr = arrays[0]!
  if (index !== undefined && Number.isInteger(index) && index >= 0 && index < arr.elements.length) {
    return Option.some(arr.elements[index]!)
  }
  if (arr.elements.length === 0 && arr.rest.length === 1) return Option.some(arr.rest[0]!)
  return Option.none()
}

const fitsStructLit = (node: Node.Node, ast: SchemaAST.AST): boolean => {
  if (!Node.$is('Lit')(node)) return false
  if (node.value === null) return true
  if (typeof node.value !== 'object' || Array.isArray(node.value)) return false
  const struct = structAstOf(ast)
  if (Option.isNone(struct)) return false
  const declared = new Set(
    struct.value.propertySignatures.flatMap(prop =>
      typeof prop.name === 'string' ? [prop.name] : [],
    ),
  )
  return Object.keys(node.value).every(key => declared.has(key))
}

/**
 * Two record Schemas joined field by field (`unionAst`): none where they
 * differ in a field's name, position or optionality. A field's write plan is
 * the hold plan of its union, which holds only where the branches' plans
 * agree (`agreedHoldPlan` over the union's members).
 */
const joinStructAst = (
  a: SchemaAST.Objects,
  b: SchemaAST.Objects,
): Option.Option<SchemaAST.Objects> => {
  if (a === b) return Option.some(a)
  if (
    a.indexSignatures.length !== 0 ||
    b.indexSignatures.length !== 0 ||
    a.propertySignatures.length !== b.propertySignatures.length
  ) {
    return Option.none()
  }
  const fields: Array<SchemaAST.PropertySignature> = []
  for (const [index, prop] of a.propertySignatures.entries()) {
    const other = b.propertySignatures[index]!
    if (typeof prop.name !== 'string' || other.name !== prop.name) return Option.none()
    if (prop.type === other.type) {
      fields.push(prop)
      continue
    }
    const omitted = absenceOf(prop.type).forms.omitted
    if (omitted !== absenceOf(other.type).forms.omitted) return Option.none()
    // The joined field keeps the key's optionality, which lives on its type's context.
    const joined = unionAst(prop.type, other.type, omitted ? prop.type.context : undefined)
    fields.push(new SchemaAST.PropertySignature(prop.name, joined))
  }
  return Option.some(new SchemaAST.Objects(fields, []))
}

const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (left === right) return Option.some(left)
  const leftStruct = structAstOf(left)
  const rightStruct = structAstOf(right)
  return Option.isSome(leftStruct) && Option.isSome(rightStruct)
    ? joinStructAst(leftStruct.value, rightStruct.value)
    : Option.some(unionAst(left, right))
}

const sameBranchAst = (
  leftNode: Node.Node,
  rightNode: Node.Node,
  known: Known,
): Option.Option<SchemaAST.AST> => {
  const left = astOfNode(leftNode, known)
  const right = astOfNode(rightNode, known)
  if (Option.isSome(left) && Option.isSome(right)) {
    return unifyAst(left.value, right.value)
  }
  if (Option.isSome(left) && fitsStructLit(rightNode, left.value)) return left
  if (Option.isSome(right) && fitsStructLit(leftNode, right.value)) return right
  return Option.none()
}

const astOfNode = (node: Node.Node, known: Known): Option.Option<SchemaAST.AST> => {
  const carried = known(node)
  if (carried !== undefined) return Option.some(carried.ast)
  return Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast }) => ast,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (op.id === 'arr.at' && args.length >= 2) {
        const listAst = astOfNode(args[0]!, known)
        const index =
          Node.$is('Lit')(args[1]!) && typeof args[1].value === 'number' ? args[1].value : undefined
        return Option.flatMap(listAst, ast => elementAstOfArray(ast, index))
      }
      if (
        op.id === 'rec.get' &&
        args.length >= 2 &&
        Node.$is('Lit')(args[1]!) &&
        typeof args[1].value === 'string'
      ) {
        const fieldName = args[1].value
        return Option.flatMap(astOfNode(args[0]!, known), ast =>
          Option.flatMap(structAstOf(ast), struct => {
            const prop = struct.propertySignatures.find(p => p.name === fieldName)
            return prop === undefined ? Option.none() : Option.some(prop.type)
          }),
        )
      }
      if (op.id === 'null.coalesce' && args.length === 2) {
        return sameBranchAst(args[0]!, args[1]!, known)
      }
      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return astOfNode(args[0]!, known)
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => sameBranchAst(then, otherwise, known),
    Match: ({ cases, otherwise }) => {
      const branches = [
        ...cases.map(([, arm]) => arm),
        ...(Option.isSome(otherwise) ? [otherwise.value] : []),
      ]
      let current: Option.Option<SchemaAST.AST> = Option.none()
      for (const branch of branches) {
        const found = astOfNode(branch, known)
        if (Option.isSome(found)) {
          if (Option.isNone(current)) current = found
          else {
            const unified = unifyAst(current.value, found.value)
            if (Option.isNone(unified)) return Option.none()
            current = unified
          }
        }
      }
      if (Option.isNone(current)) return Option.none()
      return branches.every(
        branch => Option.isSome(astOfNode(branch, known)) || fitsStructLit(branch, current.value),
      )
        ? current
        : Option.none()
    },
    Rows: rows => {
      if (rows.fold.id === 'find') {
        return Option.isSome(rows.value)
          ? astOfNode(rows.value.value, known)
          : Option.flatMap(astOfNode(Node.rowsSource(rows.over), known), ast =>
              elementAstOfArray(ast, undefined),
            )
      }
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return astOfNode(Node.rowsSource(rows.over), known)
      }
      return Option.none()
    },
  })
}

export type FieldSpec = (readonly [string, boolean] | readonly [string, boolean, boolean]) & {
  readonly [FieldHoldKey]?: FieldHoldMeta
}

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

/**
 * Field descriptor for `rec.make`, compiled once from the writer's hold plan
 * (`writePlanOf`). Every nested held form (`Option`, `optional(Option)`,
 * `Sets.of`, `Arr.keyed`, `Key.by`, tuples, arrays, structs, records, unions)
 * is rebuilt through that plan, and a null is stored as each place holds absence.
 */
export const fieldSpec = (name: string, type: SchemaAST.AST): FieldSpec => {
  const absence = absenceOf(type)
  const option = absence.isOption
  const omitNull = absentWriteOf(type) === 'omit'
  const plan = Option.map(writePlanOf(type, []), compiled => compiled.plan)
  return attachFieldHold(name, option, omitNull, plan)
}

/** The `Schema.Struct` carried by a `Rec` expression or a struct-yielding expression, when known. */
export const schemaOf = (record: Expr<never, unknown>): Option.Option<StructSchema> => {
  const known = knownIn(record)
  const carried = known(record.node)
  if (carried !== undefined) return Option.some(carried)
  if (Path.isPath(record) && Option.isSome(record.ast)) {
    const ast = structAstOf(record.ast.value)
    if (Option.isNone(ast)) return Option.none()
    return Option.orElse(
      Option.flatMap(rootOf(record), root => structFromRoot(root, record.segments)),
      () => Option.some(structFromAst(ast.value)),
    )
  }
  return Option.flatMap(astOfNode(record.node, known), ast =>
    Option.map(structAstOf(ast), structFromAst),
  )
}
