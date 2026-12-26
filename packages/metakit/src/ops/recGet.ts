/**
 * `rec.get` and `Rec.get`: read a single field from a record expression
 * (struct path, `Rec.make`, `Arr.at` of records, etc.), returning `null` when
 * the record is `null` or the field is absent / `Option.none()`.
 */
import { coreOp, screensNone } from './coreOp.js'
import { Function, Option } from 'effect'
import { declaredFieldOf } from '../fieldSelector.js'
import { readOwnEnumerableField } from '../logicalDomain.js'
import * as Node from '../node.js'
import { readHeld } from '../nodeText.js'
import type * as Path from '../path.js'
import type { Expr } from '../path.js'
import { isPlainObject } from '../platform.js'
import { wrapOver } from './core.js'
import {
  schemaOf,
  structAstOf,
  structFromAst,
  unwrapSchema,
  withRecordSchema,
} from './recSchema.js'

type FieldKeyOf<E, F> = F extends Path.Field<E, infer K> ? K : never

/**
 * `rec.get(record, fieldName)`: the value of `fieldName` on `record`, read as
 * a path reads one (an `Option` is its value or `null`, `undefined` is `null`,
 * `-0` is `0`, and a missing own property is `null`). Null where either operand
 * is null; refused where `record` is not a plain object or `fieldName` is not
 * a string.
 */
export const getOp: Node.Op<'rec.get'> = /* @__PURE__ */ coreOp({
  id: 'rec.get',
  returns: 'operand',
  nulls: 'strict',
  screens: screensNone,
  evaluate: ([record, fieldName]) => {
    if (!isPlainObject(record)) return Node.illTyped('rec.get', 'a record', record)
    if (typeof fieldName !== 'string') return Node.illTyped('rec.get', 'a field name', fieldName)
    const lookedUp = readOwnEnumerableField(record, fieldName, 'rec.get')
    if (!lookedUp.ok) return lookedUp.refusal
    const raw: unknown = lookedUp.value
    return readHeld(raw)
  },
  properties: {},
})

/** Read a single field from a record expression (data-first or `.pipe`). */
export const get: {
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => F,
  ): (
    record: Expr<Env, R>,
  ) => Expr<
    Env,
    Path.Read<NonNullable<R>[FieldKeyOf<NonNullable<R>, F>]> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    record: Expr<Env, R>,
    select: (record: Path.Fields<NonNullable<R>>) => F,
  ): Expr<
    Env,
    Path.Read<NonNullable<R>[FieldKeyOf<NonNullable<R>, F>]> | (null extends R ? null : never)
  >
} = /* @__PURE__ */ Function.dual(
  2,
  (record: Expr<never, object | null>, select: (record: never) => unknown) => {
    const schema = schemaOf(record)
    const fieldName = declaredFieldOf(
      Option.map(schema, struct => struct.ast),
      select,
      'Rec.get',
    )
    const expr = wrapOver(
      Node.Call({
        op: getOp,
        args: [record.node, Node.Lit({ value: fieldName })],
      }),
      [record],
    )
    if (Option.isSome(schema) && Object.hasOwn(schema.value.fields, fieldName)) {
      const fieldSchema = schema.value.fields[fieldName]!
      const nested = unwrapSchema(fieldSchema)
      if (nested !== undefined) return withRecordSchema(expr, nested)
      const nestedAst = structAstOf(fieldSchema.ast)
      if (Option.isSome(nestedAst)) return withRecordSchema(expr, structFromAst(nestedAst.value))
    }
    return expr
  },
)

/** The part of `node` that `rest` names, read off what it gives. */
export const partOf = (node: Node.Node, rest: ReadonlyArray<string>): Node.Node =>
  rest.reduce<Node.Node>(
    (part, name) => Node.Call({ op: getOp, args: [part, Node.Lit({ value: name })] }),
    node,
  )
