/**
 * `rec.get` and `Rec.get`: read a single field from a record expression
 * (struct path, `Rec.make`, `Arr.at` of records, etc.), returning `null` when
 * the record is `null` or the field is absent / `Option.none()`.
 */
import { Function, Option } from 'effect'
import type { Schema } from 'effect'
import { declaredFieldOf } from '../fieldSelector.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { isPlainObject } from '../plain.js'
import { wrap } from './core.js'
import {
  isStructSchema,
  schemaOf,
  structAstOf,
  structFromAst,
  unwrapSchema,
  withRecordSchema,
} from './recSchema.js'

type FieldKeyOf<E, F> = F extends Path.Field<E, infer K> ? K : never
type AnyFieldOf<E> = Path.Fields<E>[keyof Path.Fields<E>]

/**
 * `rec.get(record, fieldName)`: the value of `fieldName` on `record`, read as
 * a path reads one (an `Option` is its value or `null`, `undefined` is `null`,
 * `-0` is `0`, and a missing own property is `null`). Null where either operand
 * is null; refused where `record` is not a plain object or `fieldName` is not
 * a string.
 */
export const recGetOp: Node.Op<'rec.get'> = {
  id: 'rec.get',
  returns: 'operand',
  nulls: 'strict',
  evaluate: ([record, fieldName]) => {
    if (!isPlainObject(record)) return Node.illTyped('rec.get', 'a record', record)
    if (typeof fieldName !== 'string') return Node.illTyped('rec.get', 'a field name', fieldName)
    const raw: unknown = Object.hasOwn(record, fieldName) ? record[fieldName] : null
    const value = Path.readable(raw)
    if (value === undefined) return null
    return Object.is(value, -0) ? 0 : value
  },
  properties: {},
}

/** Read a single field from a record expression (data-first or `.pipe`). */
export const get: {
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => F,
  ): (
    record: Expr<Env, R>,
  ) => Expr<
    Env,
    Path.Read<NonNullable<R>[FieldKeyOf<NonNullable<R>, F>]> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    record: Expr<Env, R>,
    select: (record: Path.Fields<NonNullable<R>>) => F,
  ): Expr<
    Env,
    Path.Read<NonNullable<R>[FieldKeyOf<NonNullable<R>, F>]> | (null extends R ? null : never)
  >
} = Function.dual(2, (record: Expr<never, object | null>, select: (record: never) => unknown) => {
  const schema = schemaOf(record)
  const fieldName = declaredFieldOf(
    Option.map(schema, struct => struct.ast),
    select,
    'Rec.get',
  )
  const expr = wrap(
    Node.Call({
      op: recGetOp,
      args: [record.node, Node.Lit({ value: fieldName })],
    }),
  )
  if (Option.isSome(schema) && Object.hasOwn(schema.value.fields, fieldName)) {
    const fieldSchema = schema.value.fields[fieldName]
    const nested = unwrapSchema(fieldSchema)
    if (isStructSchema(nested)) return withRecordSchema(expr, nested)
    if (
      (typeof fieldSchema === 'object' || typeof fieldSchema === 'function') &&
      fieldSchema !== null &&
      'ast' in fieldSchema
    ) {
      const nestedAst = structAstOf((fieldSchema as Schema.Top).ast)
      if (Option.isSome(nestedAst)) return withRecordSchema(expr, structFromAst(nestedAst.value))
    }
  }
  return expr
})
