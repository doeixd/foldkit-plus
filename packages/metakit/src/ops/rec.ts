/**
 * `rec.make`, `rec.get` and the `Rec` namespace (`make`, `get`, `with`, `pick`,
 * `omit`, `merge`, `schemaOf`): typed record construction, field reading, and
 * transformation over Effect `Schema.Struct`s.
 */
import { Function, Option, SchemaAST, Struct } from 'effect'
import type { Schema } from 'effect'
import { fieldsOf } from '../fieldSelector.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'
import * as Bool from './bool.js'
import { toNode, wrap, type ExprInput } from './core.js'
import * as Opt from './opt.js'
import { getOp } from './recGet.js'
import {
  asStructSchema,
  carriedSchema,
  fieldSpec,
  KeyedHoldKey,
  schemaOf,
  structAstOf,
  structFromAst,
  structFromRoot,
  withRecordSchema,
  type FieldSpec,
  type StructSchema,
} from './recSchema.js'

export { get, getOp } from './recGet.js'
export { schemaOf }

const nullLit: Node.Node = Node.Lit({ value: null })

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never

type NonUnknown<T> = unknown extends T ? never : T
type ExprEnv<T> = T extends Expr<infer E, unknown> ? NonUnknown<E> : never
type EnvOfValues<V> = [ExprEnv<V>] extends [never] ? unknown : UnionToIntersection<ExprEnv<V>>
type ExactKeys<F, Allowed> = { readonly [K in Exclude<keyof F, keyof Allowed>]: never }
type Simplify<T> = { [K in keyof T]: T[K] } & {}
type FieldKeyOf<E, F> = F extends Path.Field<E, infer K> ? K : never
type AnyFieldOf<E> = Path.Fields<E>[keyof Path.Fields<E>]

/** Fields accepted by `Rec.make`: an `ExprInput` per field, omitting `_tag` when it is a single literal. */
export type MakeFields<M> = {
  readonly [K in keyof M as K extends '_tag' ? (string extends M[K] ? K : never) : K]: ExprInput<
    never,
    Path.Read<M[K]>
  >
}

/** Partial field updates accepted by `Rec.with`. */
export type WithFields<M> = {
  readonly [K in keyof M]?: ExprInput<never, Path.Read<M[K]>>
}

/** Result type of merging `A` with `B`, where `B`'s fields win on overlap. */
export type Merged<A, B> = Simplify<Omit<A, keyof B> & B>

/** A list of `[name, option, omitNull?, 'set'?]` tuples: anything else, from data, is refused, never thrown on. */
const isFieldList = (value: unknown): value is ReadonlyArray<FieldSpec> =>
  Array.isArray(value) &&
  value.every(
    field =>
      Array.isArray(field) &&
      typeof field[0] === 'string' &&
      typeof field[1] === 'boolean' &&
      (field.length === 2 ||
        (field.length === 3 && typeof field[2] === 'boolean') ||
        (field.length === 4 && typeof field[2] === 'boolean' && field[3] === 'set')),
  )

/**
 * `rec.make(fields, ...values)`: the record of those fields to those values,
 * each field a `[name, option]` (or extended with `omitNull` / `'set'`, plus
 * `KeyedHoldKey` for `Arr.keyed`) tuple: where `option` is true the Schema
 * holds the field as an Effect `Option`, which takes the value as some and
 * null as none; where `'set'` or `KeyedHoldKey` is present, non-null arrays
 * are rebuilt in their declared held form. A refused value refuses the record;
 * a null value is held as it is (or omitted when `omitNull` is true), for the
 * Schema to take or refuse.
 */
export const makeOp: Node.Op<'rec.make'> = {
  id: 'rec.make',
  returns: 'operand',
  nulls: 'own',
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [fields, ...values] = args
    if (!isFieldList(fields) || fields.length !== values.length) {
      return Node.illTyped('rec.make', 'a field per value', fields)
    }
    const entries: Array<readonly [string, unknown]> = []
    for (let index = 0; index < fields.length; index++) {
      const spec = fields[index]!
      const [name, option, omitNull, hold] = spec
      let value: unknown = values[index] ?? null
      if (omitNull === true && value === null) continue
      if (value !== null) {
        if (hold === 'set') {
          if (Array.isArray(value)) value = new Set(value)
        } else {
          const keyed = spec[KeyedHoldKey]
          if (
            keyed !== undefined &&
            !(
              Path.isHeldList(value) &&
              value.keyField === keyed.field &&
              Boolean(value.structured) === keyed.structured
            ) &&
            (Array.isArray(value) || Path.isHeldList(value))
          ) {
            const built = keyed.rows(Array.isArray(value) ? value : value.toArray())
            if (Node.isRefusal(built)) return built
            value = built
          }
        }
      }
      entries.push([name, option ? Option.fromNullOr(value) : value])
    }
    return Object.fromEntries(entries)
  },
  properties: {},
}

/**
 * The struct of `structs` a record with `fields` is a value of: the one that
 * declares every field it holds and whose literal fields (a tag) it holds as
 * those literals. `Transition.replace` builds a record of one member, so a
 * reader finds that member again from the record alone.
 */
export const memberOfRecord = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): Option.Option<SchemaAST.Objects> =>
  Option.fromUndefinedOr(
    structs.find(member => {
      const declared = new Map(
        member.propertySignatures.flatMap(property =>
          typeof property.name === 'string' ? [[property.name, property.type] as const] : [],
        ),
      )
      return (
        fields.every(([name]) => declared.has(name)) &&
        [...declared].every(([name, type]) => {
          if (!SchemaAST.isLiteral(type) || SchemaAST.isOptional(type)) return true
          const held = fields.find(([each]) => each === name)?.[1]
          return held !== undefined && Node.$is('Lit')(held) && held.value === type.literal
        })
      )
    }),
  )

/** The fields and values of a `rec.make` call, where `node` is one. */
export const recordFields = (
  node: Node.Node,
): Option.Option<ReadonlyArray<readonly [string, Node.Node]>> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'rec.make') {
    return Option.none()
  }
  const [spec, ...values] = node.args
  if (
    spec === undefined ||
    !Node.$is('Lit')(spec) ||
    !Array.isArray(spec.value) ||
    spec.value.length !== values.length
  ) {
    return Option.none()
  }
  return Option.some(
    spec.value.map((field, index) => [
      String((field as ReadonlyArray<unknown>)[0]),
      values[index]!,
    ]),
  )
}

const mayBeAbsent = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isOptional(ast) ||
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  Option.isSome(Path.optionInner(ast)) ||
  (SchemaAST.isUnion(ast) && ast.types.some(mayBeAbsent))

const declaredNames = (ast: SchemaAST.Objects): ReadonlySet<string> =>
  new Set(
    ast.propertySignatures.flatMap(prop => (typeof prop.name === 'string' ? [prop.name] : [])),
  )

const literalOf = (ast: SchemaAST.AST): Option.Option<unknown> =>
  SchemaAST.isLiteral(ast) && !SchemaAST.isOptional(ast) ? Option.some(ast.literal) : Option.none()

interface RecordInfo {
  readonly struct: StructSchema
  readonly ast: SchemaAST.Objects
  readonly fields: ReadonlyMap<string, Node.Node>
  readonly presentCond: Option.Option<Node.Node>
}

const inspectRecord = (record: Expr<never, unknown>, caller: string): RecordInfo => {
  if (Path.isPath(record)) {
    const held = Option.getOrThrowWith(
      record.ast,
      () => new Error(`[metakit] ${caller}: record path has no Schema`),
    )
    const ast = Option.getOrThrowWith(
      structAstOf(held),
      () => new Error(`[metakit] ${caller}: expected a struct record`),
    )
    const struct = Option.getOrElse(
      Option.flatMap(rootOf(record), root => structFromRoot(root, record.segments)),
      () => structFromAst(ast),
    )
    const fields = new Map<string, Node.Node>()
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      fields.set(
        prop.name,
        Path.make([...record.segments, prop.name], Option.some(prop.type), record.node.bound).node,
      )
    }
    const presentCond = mayBeAbsent(held) ? Option.some(Opt.isSome(record).node) : Option.none()
    return { struct, ast, fields, presentCond }
  }

  let innerNode: Node.Node = record.node
  let presentCond: Option.Option<Node.Node> = Option.none()
  if (
    Node.$is('If')(innerNode) &&
    Node.$is('Lit')(innerNode.otherwise) &&
    innerNode.otherwise.value === null
  ) {
    presentCond = Option.some(innerNode.cond)
    innerNode = innerNode.then
  }

  const extracted = recordFields(innerNode)
  if (Option.isNone(extracted)) {
    const resolved = schemaOf(record)
    if (Option.isNone(resolved)) {
      throw new Error(`[metakit] ${caller}: expected a struct path or record expression`)
    }
    const struct = resolved.value
    const ast = Option.getOrThrowWith(
      structAstOf(struct.ast),
      () => new Error(`[metakit] ${caller}: expected a struct record`),
    )
    const fields = new Map<string, Node.Node>()
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      fields.set(
        prop.name,
        Node.Call({ op: getOp, args: [record.node, Node.Lit({ value: prop.name })] }),
      )
    }
    return { struct, ast, fields, presentCond: Option.some(Opt.isSome(record).node) }
  }
  const struct = carriedSchema(record)
  if (struct === undefined) {
    throw new Error(`[metakit] ${caller}: record expression has no Schema`)
  }
  const ast = Option.getOrThrowWith(
    structAstOf(struct.ast),
    () => new Error(`[metakit] ${caller}: expected a struct record`),
  )
  return { struct, ast, fields: new Map(extracted.value), presentCond }
}

const buildRecNode = (
  ast: SchemaAST.Objects,
  lookup: (name: string) => Option.Option<Node.Node>,
  presentCond: Option.Option<Node.Node>,
  caller: string,
): Node.Node => {
  const spec: Array<FieldSpec> = []
  const values: Array<Node.Node> = []
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const found = lookup(prop.name)
    if (Option.isNone(found)) {
      if (SchemaAST.isOptional(prop.type)) continue
      throw new Error(`[metakit] ${caller}: missing field "${prop.name}"`)
    }
    spec.push(fieldSpec(prop.name, prop.type))
    values.push(found.value)
  }
  const recNode = Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })
  return Option.match(presentCond, {
    onNone: () => recNode,
    onSome: cond => Node.If({ cond, then: recNode, otherwise: nullLit }),
  })
}

/**
 * Build a `rec.make` expression for a `Schema.Struct` (or `Schema.TaggedStruct`,
 * filling `_tag` automatically when it is a single literal).
 */
export const make = <
  S extends Schema.Top & { readonly Type: object },
  const F extends MakeFields<S['Type']>,
>(
  schema: S,
  fields: F & ExactKeys<F, MakeFields<S['Type']>>,
): Expr<EnvOfValues<F[keyof F]>, S['Type']> => {
  const ast = schema.ast
  if (!SchemaAST.isObjects(ast)) {
    throw new Error('[metakit] Rec.make: expected a Schema.Struct')
  }
  const given = fields as Readonly<Record<string, unknown>>
  const declared = new Set<string>()
  const spec: Array<FieldSpec> = []
  const values: Array<Node.Node> = []
  for (const property of ast.propertySignatures) {
    if (typeof property.name !== 'string') continue
    const name = property.name
    declared.add(name)
    const value: Option.Option<Node.Node> = Object.hasOwn(given, name)
      ? Option.some(toNode(given[name] as ExprInput<never, unknown>))
      : name === '_tag'
        ? Option.map(literalOf(property.type), literal => Node.Lit({ value: literal }))
        : Option.none()
    if (Option.isNone(value)) {
      if (SchemaAST.isOptional(property.type)) continue
      throw new Error(`[metakit] Rec.make: missing required field "${name}"`)
    }
    spec.push(fieldSpec(name, property.type))
    values.push(value.value)
  }
  const extra = Object.keys(given).find(name => !declared.has(name))
  if (extra !== undefined) {
    throw new Error(`[metakit] Rec.make: "${extra}" is not a field of this struct`)
  }
  const node = Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })
  return withRecordSchema(
    wrap<EnvOfValues<F[keyof F]>, S['Type']>(node),
    asStructSchema(schema, ast),
  )
}

/** Copy a record with one or more fields replaced (data-first or `.pipe`). */
const with_: {
  <Env, R extends object | null, const C extends WithFields<NonNullable<R>>>(
    changes: C & ExactKeys<C, WithFields<NonNullable<R>>>,
  ): (record: Expr<Env, R>) => Expr<Env & EnvOfValues<C[keyof C]>, R>
  <Env, R extends object | null, const C extends WithFields<NonNullable<R>>>(
    record: Expr<Env, R>,
    changes: C & ExactKeys<C, WithFields<NonNullable<R>>>,
  ): Expr<Env & EnvOfValues<C[keyof C]>, R>
} = /* @__PURE__ */ Function.dual(
  2,
  (record: Expr<never, object | null>, changes: Record<string, unknown>) => {
    const info = inspectRecord(record, 'Rec.with')
    const declared = declaredNames(info.ast)
    const extra = Object.keys(changes).find(name => !declared.has(name))
    if (extra !== undefined) {
      throw new Error(`[metakit] Rec.with: "${extra}" is not a field of this record`)
    }
    const node = buildRecNode(
      info.ast,
      name =>
        Object.hasOwn(changes, name)
          ? Option.some(toNode(changes[name] as ExprInput<never, unknown>))
          : Option.fromUndefinedOr(info.fields.get(name)),
      info.presentCond,
      'Rec.with',
    )
    return withRecordSchema(wrap(node), info.struct)
  },
)

export { with_ as with }

const projectRecord = (
  record: Expr<never, object | null>,
  select: (record: never) => unknown,
  derive: (struct: StructSchema, names: ReadonlyArray<string>) => StructSchema,
  caller: string,
): Expr<never, unknown> => {
  const info = inspectRecord(record, caller)
  const raw = fieldsOf(Option.some(info.ast), select, caller)
  const names = typeof raw === 'string' ? [raw] : raw
  const declared = declaredNames(info.ast)
  const missing = names.find(name => !declared.has(name))
  if (missing !== undefined) {
    throw new Error(`[metakit] ${caller}: the record has no field "${missing}"`)
  }
  const nextSchema = derive(info.struct, names)
  const nextAst = Option.getOrThrowWith(
    structAstOf(nextSchema.ast),
    () => new Error(`[metakit] ${caller}: derived Schema is not a struct`),
  )
  const node = buildRecNode(
    nextAst,
    name => Option.fromUndefinedOr(info.fields.get(name)),
    info.presentCond,
    caller,
  )
  return withRecordSchema(wrap(node), nextSchema)
}

/** Project selected fields from a record (`Schema.mapFields(Struct.pick(...))`). */
export const pick: {
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): (
    record: Expr<Env, R>,
  ) => Expr<
    Env,
    Pick<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    record: Expr<Env, R>,
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): Expr<
    Env,
    Pick<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
} = /* @__PURE__ */ Function.dual(
  2,
  (record: Expr<never, object | null>, select: (record: never) => unknown) =>
    projectRecord(
      record,
      select,
      (struct, names) => struct.mapFields(Struct.pick(names as ReadonlyArray<never>)),
      'Rec.pick',
    ),
)

/** Drop selected fields from a record (`Schema.mapFields(Struct.omit(...))`). */
export const omit: {
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): (
    record: Expr<Env, R>,
  ) => Expr<
    Env,
    Omit<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends AnyFieldOf<NonNullable<R>>>(
    record: Expr<Env, R>,
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): Expr<
    Env,
    Omit<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
} = /* @__PURE__ */ Function.dual(
  2,
  (record: Expr<never, object | null>, select: (record: never) => unknown) =>
    projectRecord(
      record,
      select,
      (struct, names) => struct.mapFields(Struct.omit(names as ReadonlyArray<never>)),
      'Rec.omit',
    ),
)

/** Combine two records with the right record's fields winning (`Schema.mapFields(Struct.assign(...))`). */
export const merge: {
  <EnvB, B extends object | null>(
    other: Expr<EnvB, B>,
  ): <EnvA, A extends object | null>(
    self: Expr<EnvA, A>,
  ) => Expr<
    EnvA & EnvB,
    Merged<NonNullable<A>, NonNullable<B>> | (null extends A | B ? null : never)
  >
  <EnvA, A extends object | null, EnvB, B extends object | null>(
    self: Expr<EnvA, A>,
    other: Expr<EnvB, B>,
  ): Expr<EnvA & EnvB, Merged<NonNullable<A>, NonNullable<B>> | (null extends A | B ? null : never)>
} = /* @__PURE__ */ Function.dual(
  2,
  (self: Expr<never, object | null>, other: Expr<never, object | null>) => {
    const left = inspectRecord(self, 'Rec.merge')
    const right = inspectRecord(other, 'Rec.merge')
    const mergedSchema = left.struct.mapFields(Struct.assign(right.struct.fields))
    const mergedAst = Option.getOrThrowWith(
      structAstOf(mergedSchema.ast),
      () => new Error('[metakit] Rec.merge: derived Schema is not a struct'),
    )
    const presentCond: Option.Option<Node.Node> = Option.match(left.presentCond, {
      onNone: () => right.presentCond,
      onSome: leftCond =>
        Option.match(right.presentCond, {
          onNone: () => Option.some(leftCond),
          onSome: rightCond =>
            Option.some(
              Bool.and(wrap<unknown, boolean>(leftCond), wrap<unknown, boolean>(rightCond)).node,
            ),
        }),
    })
    const node = buildRecNode(
      mergedAst,
      name =>
        right.fields.has(name)
          ? Option.some(right.fields.get(name)!)
          : Option.fromUndefinedOr(left.fields.get(name)),
      presentCond,
      'Rec.merge',
    )
    return withRecordSchema(wrap(node), mergedSchema)
  },
)
