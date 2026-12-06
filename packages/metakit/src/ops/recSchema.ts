/**
 * `Schema.Struct` carrier and AST/Schema unwrapping helpers shared by `Rec`
 * operations (`rec.ts`, `recGet.ts`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'
import { present } from '../schemaAdmits.js'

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

const sameBranchAst = (leftNode: Node.Node, rightNode: Node.Node): Option.Option<SchemaAST.AST> => {
  const left = astOfNode(leftNode)
  const right = astOfNode(rightNode)
  if (Option.isSome(left) && Option.isSome(right)) {
    return left.value === right.value ? left : Option.none()
  }
  if (Option.isSome(left) && fitsStructLit(rightNode, left.value)) return left
  if (Option.isSome(right) && fitsStructLit(leftNode, right.value)) return right
  return Option.none()
}

const astOfNode = (node: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast }) => ast,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (op.id === 'arr.at' && args.length >= 2) {
        const listAst = astOfNode(args[0]!)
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
        return Option.flatMap(astOfNode(args[0]!), ast =>
          Option.flatMap(structAstOf(ast), struct => {
            const prop = struct.propertySignatures.find(p => p.name === fieldName)
            return prop === undefined ? Option.none() : Option.some(prop.type)
          }),
        )
      }
      if (op.id === 'null.coalesce' && args.length === 2) {
        return sameBranchAst(args[0]!, args[1]!)
      }
      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return astOfNode(args[0]!)
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => sameBranchAst(then, otherwise),
    Match: ({ cases, otherwise }) => {
      const branches = [
        ...cases.map(([, arm]) => arm),
        ...(Option.isSome(otherwise) ? [otherwise.value] : []),
      ]
      let current: Option.Option<SchemaAST.AST> = Option.none()
      for (const branch of branches) {
        const found = astOfNode(branch)
        if (Option.isSome(found)) {
          if (Option.isNone(current)) current = found
          else if (current.value !== found.value) return Option.none()
        }
      }
      if (Option.isNone(current)) return Option.none()
      return branches.every(
        branch => Option.isSome(astOfNode(branch)) || fitsStructLit(branch, current.value),
      )
        ? current
        : Option.none()
    },
    Rows: rows => {
      if (rows.fold.id === 'find') {
        return Option.isSome(rows.value)
          ? astOfNode(rows.value.value)
          : Option.flatMap(astOfNode(Node.rowsSource(rows.over)), ast =>
              elementAstOfArray(ast, undefined),
            )
      }
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return astOfNode(Node.rowsSource(rows.over))
      }
      return Option.none()
    },
  })

export interface KeyedFieldHold {
  readonly field: string
  readonly structured: boolean
  readonly rows: (rows: ReadonlyArray<unknown>) => unknown
}

export const KeyedHoldKey: unique symbol = Symbol('metakit/Rec.keyedHold')

export type FieldSpec = (
  | readonly [string, boolean]
  | readonly [string, boolean, boolean]
  | readonly [string, boolean, boolean, 'set']
) & {
  readonly [KeyedHoldKey]?: KeyedFieldHold
}

const keyedHoldOf = (ast: SchemaAST.AST): KeyedFieldHold | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const ann: unknown = ast.annotations?.[Path.KEYED_ANNOTATION_KEY]
  if (
    typeof ann !== 'object' ||
    ann === null ||
    !('field' in ann) ||
    typeof ann.field !== 'string' ||
    !('rows' in ann) ||
    typeof ann.rows !== 'function'
  ) {
    return undefined
  }
  return {
    field: ann.field,
    structured: 'structured' in ann && ann.structured !== undefined,
    // cast: `Arr.keyed` stores its row-holding function under KEYED_ANNOTATION_KEY.
    rows: ann.rows as KeyedFieldHold['rows'],
  }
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
 * Field descriptor for `rec.make`: `[name, option]` (or `[name, false, true]`
 * for `omitNull`, or `[name, option, omitNull, 'set']` for `Sets.of`). For
 * `Arr.keyed`, keeps the static `[name, option]` tuple so `Compile` can still
 * lower the record and attaches the declaration's row builder on `KeyedHoldKey`.
 */
export const fieldSpec = (name: string, type: SchemaAST.AST): FieldSpec => {
  const option = Option.isSome(Path.optionInner(type))
  const forms = absenceOf(type).forms
  const omitNull = !option && forms.omitted && !forms.null
  const members = present(unwrapSuspend(type)).map(unwrapSuspend)
  if (members.length === 1) {
    const only = members[0]!
    if (Option.isSome(Path.setListOf(only))) {
      return [name, option, omitNull, 'set']
    }
    const keyed = keyedHoldOf(only)
    if (keyed !== undefined) {
      const entry: FieldSpec = option
        ? [name, true]
        : omitNull
          ? [name, false, true]
          : [name, false]
      Object.defineProperty(entry, KeyedHoldKey, { value: keyed })
      return entry
    }
  }
  if (option) return [name, true]
  return omitNull ? [name, false, true] : [name, false]
}

/** The `Schema.Struct` carried by a `Rec` expression or a struct-yielding expression, when known. */
export const schemaOf = (record: Expr<never, unknown>): Option.Option<StructSchema> => {
  const carried = carriedSchema(record)
  if (carried !== undefined) return Option.some(carried)
  if (Path.isPath(record) && Option.isSome(record.ast)) {
    const ast = structAstOf(record.ast.value)
    if (Option.isNone(ast)) return Option.none()
    return Option.orElse(
      Option.flatMap(rootOf(record), root => structFromRoot(root, record.segments)),
      () => Option.some(structFromAst(ast.value)),
    )
  }
  return Option.flatMap(astOfNode(record.node), ast => Option.map(structAstOf(ast), structFromAst))
}
