/**
 * `rec.make`, `rec.get` and the `Rec` namespace (`make`, `get`, `with`, `pick`,
 * `omit`, `merge`, `schemaOf`): typed record construction, field reading, and
 * transformation over Effect `Schema.Struct`s.
 */
import { coreOp, screensNone } from './coreOp.js'
import { Function, Option, SchemaAST, Struct } from 'effect'
import type { Schema } from 'effect'
import { fieldsComplete, readableNames } from '../fieldNames.js'
import { descriptorOf, hasOwn, isPlainObject, ownKeys, put } from '../platform.js'
import { fieldsOf } from '../fieldSelector.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { rootOf } from '../pathRoot.js'
import { mayReadNone } from '../readsNone.js'
import { fieldArgs, givenFields, isGiven, recordFields } from '../recordFields.js'
import { fieldPlace } from '../placeParts.js'
import { madeBeside } from './madeBeside.js'
import { refuseCollapsed } from '../collapsedAbsence.js'
import * as Bool from './bool.js'
import { nodeOf, wrapNode, wrapOver, type EnvOfEach, type ExprInput } from './core.js'
import * as Opt from './opt.js'
import { getOp } from './recGet.js'
import { makeOp } from './recMake.js'
import {
  asStructSchema,
  carriedSchema,
  schemaOf,
  structFromAst,
  structFromRoot,
  type StructSchema,
} from './recSchema.js'
import { structAstOf } from './termAst.js'

export { get, getOp } from './recGet.js'
// The operator alone: a term is put under a place by its write or its constructor, never by a call.
export { asOp } from './valueAs.js'
export { schemaOf }
export { makeOp, recordFields }

const nullLit: Node.Node = Node.Lit({ value: null })

type ExactKeys<F, Allowed> = { readonly [K in Exclude<keyof F, keyof Allowed>]: never }
type Simplify<T> = { [K in keyof T]: T[K] } & {}
type FieldKeyOf<E, F> = F extends Path.Field<E, infer K> ? K : never

/** An index signature constrains fields but does not add names to a record term. */
type Named<M> = { [K in keyof M as {} extends Record<K, unknown> ? never : K]: M[K] }
type Unlisted<M> = M extends object ? Exclude<keyof M, keyof Named<M> & (string | number)> : never
type Copyable<Env, R> = Expr<Env, R> &
  ([Unlisted<R>] extends [never]
    ? unknown
    : {
        readonly 'Rec: copying by field requires named text fields; use Rec.pick to project': never
      })

/** Inputs for named fields. A literal `_tag` is supplied automatically. A symbol can only be omitted. */
export type MakeFields<M> = {
  readonly [
    K in keyof M as K extends '_tag' ? (string extends M[K] ? K : never) : K
  ]: K extends symbol ? never : ExprInput<never, Path.Read<M[K]>>
}

// A dynamically built Struct still declares each field. Only index signatures
// on dictionary and rest schemas introduce keys without declaring them.
type DeclaredFields<S extends Schema.Top, F> = S extends {
  readonly ast: SchemaAST.Objects
  readonly fields?: never
}
  ? ExactKeys<F, Named<MakeFields<S['Type']>>>
  : ExactKeys<F, MakeFields<S['Type']>>

/** Partial field updates accepted by `Rec.with`. */
export type WithFields<M> = {
  readonly [K in keyof M]?: K extends symbol ? never : ExprInput<never, Path.Read<M[K]>>
}

/** Result type of merging `A` with `B`, where `B`'s fields win on overlap. */
export type Merged<A, B> = Simplify<Omit<A, keyof B> & B>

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

const copySource = (record: Expr<never, unknown>, caller: string): RecordInfo => {
  const info = inspectRecord(record, caller)
  if (!fieldsComplete(info.ast)) {
    throw new Error(
      `[metakit] ${caller}: copying by field requires named text fields; use Rec.pick to project`,
    )
  }
  return info
}

const inspectRecord = (record: Expr<never, unknown>, caller: string): RecordInfo => {
  if (Path.isPath(record)) {
    const held = Option.getOrThrowWith(
      Path.astOf(record),
      () => new Error(`[metakit] ${caller}: record path has no Schema`),
    )
    const ast = Option.getOrThrowWith(
      structAstOf(held),
      () => new Error(`[metakit] ${caller}: expected a struct record`),
    )
    const struct = Option.getOrElse(
      Option.flatMap(rootOf(record), root => structFromRoot(root, Path.segmentsOf(record))),
      () => structFromAst(ast),
    )
    const fields = new Map<string, Node.Node>()
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      fields.set(prop.name, nodeOf(Path.child(record, prop.name, prop.type)))
    }
    const presentCond = mayReadNone(record, held)
      ? Option.some(nodeOf(Opt.isSome(record)))
      : Option.none()
    return { struct, ast, fields, presentCond }
  }

  const outerNode = nodeOf(record)
  let innerNode: Node.Node = outerNode
  let presentCond: Option.Option<Node.Node> = Option.none()
  if (
    Node.$is('If')(innerNode) &&
    Node.$is('Lit')(innerNode.otherwise) &&
    innerNode.otherwise.value === null
  ) {
    presentCond = Option.some(innerNode.cond)
    innerNode = innerNode.then
  }

  const extracted = givenFields(innerNode)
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
        Node.Call({ op: getOp, args: [outerNode, Node.Lit({ value: prop.name })] }),
      )
    }
    return { struct, ast, fields, presentCond: Option.some(nodeOf(Opt.isSome(record))) }
  }
  const struct = carriedSchema(record) ?? Option.getOrUndefined(schemaOf(record))
  if (struct === undefined) {
    throw new Error(`[metakit] ${caller}: record expression has no Schema`)
  }
  const ast = Option.getOrThrowWith(
    structAstOf(struct.ast),
    () => new Error(`[metakit] ${caller}: expected a struct record`),
  )
  return { struct, ast, fields: new Map(extracted.value), presentCond }
}

/** Whether `changes` name a field of `ast` as undefined, which gives it nothing. */
const isLeftOut = (
  changes: Readonly<Record<string, unknown>>,
  name: string,
  ast: SchemaAST.Objects,
): boolean => {
  const declared = ast.propertySignatures.find(field => field.name === name)
  return declared !== undefined && !isGiven(changes, name, declared.type)
}

/** The field `name` of the record `info` holds, which a term of `caller` reads by itself. */
const fieldRead = (info: RecordInfo, name: string, caller: string): Option.Option<Node.Node> => {
  const declared = info.ast.propertySignatures.find(field => field.name === name)
  if (declared !== undefined) refuseCollapsed(declared.type, name, caller)
  return Option.fromUndefinedOr(info.fields.get(name))
}

const buildRecNode = (
  ast: SchemaAST.Objects,
  lookup: (name: string) => Option.Option<Node.Node>,
  presentCond: Option.Option<Node.Node>,
  caller: string,
): Node.Node => {
  const given: Array<readonly [string, Node.Node]> = []
  const leftOut: Array<string> = []
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const found = lookup(prop.name)
    if (Option.isNone(found) && !SchemaAST.isOptional(prop.type)) {
      throw new Error(`[metakit] ${caller}: missing field "${prop.name}"`)
    }
    if (Option.isSome(found)) given.push([prop.name, found.value])
    else leftOut.push(prop.name)
  }
  const recNode = Node.Call({ op: makeOp, args: fieldArgs(given, leftOut) })
  return Option.match(presentCond, {
    onNone: () => recNode,
    onSome: cond => Node.If({ cond, then: recNode, otherwise: nullLit }),
  })
}

/** Field names and the terms whose environments we carry must come from one snapshot. */
const suppliedFields = (fields: object, caller: string): Readonly<Record<string, unknown>> => {
  if (!isPlainObject(fields))
    throw new Error(`[metakit] ${caller}: expected a plain record of fields`)
  const given: Record<string, unknown> = {}
  for (const key of ownKeys(fields)) {
    if (typeof key !== 'string')
      throw new Error(`[metakit] ${caller}: cannot construct a symbol field`)
    const field = descriptorOf(fields, key)
    if (!field || !hasOwn(field, 'value'))
      throw new Error(`[metakit] ${caller}: expected a data field "${key}"`)
    put(given, key, field.value)
  }
  return given
}

/**
 * Build a `rec.make` expression for a `Schema.Struct` (or `Schema.TaggedStruct`,
 * filling `_tag` automatically when it is a single literal). The term names text
 * fields only. An index signature may constrain them but adds no names.
 */
export const make = <
  S extends Schema.Top & { readonly Type: object },
  const F extends MakeFields<S['Type']>,
>(
  schema: S,
  fields: F & DeclaredFields<S, F>,
): Expr<EnvOfEach<F[keyof F]>, Path.Read<S['Type']>> & Path.StoredRecord<S['Type']> => {
  const ast = readableNames(schema.ast)
  if (!SchemaAST.isObjects(ast)) {
    throw new Error('[metakit] Rec.make: expected a Schema.Struct')
  }
  const given = suppliedFields(fields, 'Rec.make')
  const declared = new Set<string>()
  const entries: Array<readonly [string, Node.Node]> = []
  const leftOut: Array<string> = []
  for (const property of ast.propertySignatures) {
    const optional = SchemaAST.isOptional(property.type)
    if (typeof property.name !== 'string') {
      if (optional) continue
      throw new Error('[metakit] Rec.make: cannot construct a required symbol field')
    }
    const name = property.name
    declared.add(name)
    const value: Option.Option<Node.Node> = isGiven(given, name, property.type)
      ? Option.some(
          madeBeside(
            Option.some(property.type),
            given[name] as ExprInput<never, unknown>,
            'Rec.make',
          ),
        )
      : name === '_tag'
        ? Option.map(literalOf(property.type), literal => Node.Lit({ value: literal }))
        : Option.none()
    if (Option.isNone(value) && !optional) {
      throw new Error(`[metakit] Rec.make: missing required field "${name}"`)
    }
    // Every reader has a field given nothing as null, and a write leaves its key out.
    if (Option.isSome(value)) entries.push([name, value.value])
    else leftOut.push(name)
  }
  const extra = Object.keys(given).find(name => !declared.has(name))
  if (extra !== undefined) {
    throw new Error(`[metakit] Rec.make: "${extra}" is not a field of this struct`)
  }
  const node = Node.Call({ op: makeOp, args: fieldArgs(entries, leftOut) })
  return wrapOver<EnvOfEach<F[keyof F]>, Path.Read<S['Type']>>(
    node,
    Object.values(given),
    asStructSchema(schema, ast),
  )
}

/** Copy a record of named text fields with one or more replaced (data-first or `.pipe`). */
const with_: {
  <Env, R extends object | null, const C extends WithFields<NonNullable<R>>>(
    changes: C & ExactKeys<C, WithFields<NonNullable<R>>>,
  ): (record: Copyable<Env, R>) => Expr<Env & EnvOfEach<C[keyof C]>, R>
  <Env, R extends object | null, const C extends WithFields<NonNullable<R>>>(
    record: Copyable<Env, R>,
    changes: C & ExactKeys<C, WithFields<NonNullable<R>>>,
  ): Expr<Env & EnvOfEach<C[keyof C]>, R>
} = /* @__PURE__ */ Function.dual(
  2,
  (record: Expr<never, object | null>, fields: Record<string, unknown>) => {
    const info = copySource(record, 'Rec.with')
    const changes = suppliedFields(fields, 'Rec.with')
    const declared = declaredNames(info.ast)
    const extra = Object.keys(changes).find(name => !declared.has(name))
    if (extra !== undefined) {
      throw new Error(`[metakit] Rec.with: "${extra}" is not a field of this record`)
    }
    const node = buildRecNode(
      info.ast,
      name =>
        !Object.hasOwn(changes, name)
          ? fieldRead(info, name, 'Rec.with')
          : // The new record is given nothing there, so it is not the old one's value either.
            isLeftOut(changes, name, info.ast)
            ? Option.none()
            : Option.some(
                madeBeside(
                  fieldPlace(Option.some(info.ast), name),
                  changes[name] as ExprInput<never, unknown>,
                  'Rec.with',
                ),
              ),
      info.presentCond,
      'Rec.with',
    )
    return wrapOver(node, [record, ...Object.values(changes)], info.struct)
  },
)

export { with_ as with }

const projectRecord = (
  record: Expr<never, object | null>,
  source: typeof inspectRecord,
  select: (record: never) => unknown,
  derive: (struct: StructSchema, names: ReadonlyArray<string>) => StructSchema,
  caller: string,
): Expr<never, unknown> => {
  const info = source(record, caller)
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
    name => fieldRead(info, name, caller),
    info.presentCond,
    caller,
  )
  return wrapOver(node, [record], nextSchema)
}

/** Project selected fields from a record (`Schema.mapFields(Struct.pick(...))`). */
export const pick: {
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): (
    record: Expr<Env, R>,
  ) => Expr<
    Env,
    Pick<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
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
      inspectRecord,
      select,
      (struct, names) => struct.mapFields(Struct.pick(names as ReadonlyArray<never>)),
      'Rec.pick',
    ),
)

/** Drop selected fields from a record of named text fields (`Schema.mapFields(Struct.omit(...))`). */
export const omit: {
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    select: (record: Path.Fields<NonNullable<R>>) => ReadonlyArray<F>,
  ): (
    record: Copyable<Env, R>,
  ) => Expr<
    Env,
    Omit<NonNullable<R>, FieldKeyOf<NonNullable<R>, F>> | (null extends R ? null : never)
  >
  <Env, R extends object | null, F extends Path.AnyFieldOf<NonNullable<R>>>(
    record: Copyable<Env, R>,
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
      copySource,
      select,
      (struct, names) => struct.mapFields(Struct.omit(names as ReadonlyArray<never>)),
      'Rec.omit',
    ),
)

/** Combine two records of named text fields with the right record's fields winning. */
export const merge: {
  <EnvB, B extends object | null>(
    other: Copyable<EnvB, B>,
  ): <EnvA, A extends object | null>(
    self: Copyable<EnvA, A>,
  ) => Expr<
    EnvA & EnvB,
    Merged<NonNullable<A>, NonNullable<B>> | (null extends A | B ? null : never)
  >
  <EnvA, A extends object | null, EnvB, B extends object | null>(
    self: Copyable<EnvA, A>,
    other: Copyable<EnvB, B>,
  ): Expr<EnvA & EnvB, Merged<NonNullable<A>, NonNullable<B>> | (null extends A | B ? null : never)>
} = /* @__PURE__ */ Function.dual(
  2,
  (self: Expr<never, object | null>, other: Expr<never, object | null>) => {
    const left = copySource(self, 'Rec.merge')
    const right = copySource(other, 'Rec.merge')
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
              nodeOf(
                Bool.and(
                  wrapNode<unknown, boolean>(leftCond),
                  wrapNode<unknown, boolean>(rightCond),
                ),
              ),
            ),
        }),
    })
    // A field the right Schema declares is the right's, as the merged Schema says, even where the
    // right record leaves it out: a constructor lists only the fields it was given.
    const fromRight = declaredNames(right.ast)
    const node = buildRecNode(
      mergedAst,
      name => fieldRead(fromRight.has(name) ? right : left, name, 'Rec.merge'),
      presentCond,
      'Rec.merge',
    )
    return wrapOver(node, [self, other], mergedSchema)
  },
)
