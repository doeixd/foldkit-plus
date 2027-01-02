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
import { readValue } from '../nodeText.js'
import { fieldOfHeld, openedWhole } from '../termValue.js'
import type * as Path from '../path.js'
import type { Expr } from '../path.js'
import { isPlainObject } from '../platform.js'
import { nodeOf, wrapOver } from './core.js'
import { refuseField } from './partRead.js'
import { schemaOf, structFromAst, unwrapSchema, withRecordSchema } from './recSchema.js'
import { structAstOf } from './termAst.js'

type FieldKeyOf<E, F> = F extends Path.Field<E, infer K> ? K : never

/**
 * `rec.get(record, fieldName)`: the value of `fieldName` on `record`, read as
 * a path reads one: an `Option` the record's place declares is its value or `null`,
 * `undefined` is `null`, `-0` is `0`, and a missing own property is `null`. An
 * `Option` in a record a term made is what a read gave, and stays as it is. Null where
 * either operand is null; refused where `record` is not a plain object or
 * `fieldName` is not a string.
 */
export const getOp: Node.Op<'rec.get'> = /* @__PURE__ */ coreOp({
  id: 'rec.get',
  returns: 'operand',
  nulls: 'strict',
  givesNull: 'field',
  screens: screensNone,
  evaluate: ([record, fieldName]) => {
    if (typeof fieldName === 'string') {
      const held = fieldOfHeld(record, fieldName)
      if (Option.isSome(held)) return held.value
    }
    if (!isPlainObject(record)) return Node.illTyped('rec.get', 'a record', openedWhole(record))
    if (typeof fieldName !== 'string') return Node.illTyped('rec.get', 'a field name', fieldName)
    const lookedUp = readOwnEnumerableField(record, fieldName, 'rec.get')
    if (!lookedUp.ok) return lookedUp.refusal
    const raw: unknown = lookedUp.value
    // The record is a term's own value: an `Option` in it is what a read gave, and is not opened again.
    return readValue(raw)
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
    Path.FieldOf<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    record: Expr<Env, R>,
    select: (record: Path.Fields<NonNullable<R>>) => F,
  ): Expr<
    Env,
    Path.FieldOf<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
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
    refuseField(record, fieldName, 'Rec.get')
    const expr = wrapOver(
      Node.Call({
        op: getOp,
        args: [nodeOf(record), Node.Lit({ value: fieldName })],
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
