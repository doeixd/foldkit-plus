/**
 * Schema inspector (`@doeixd/metakit/inspect`) for forms, data grids, CMS fields, and
 * AI agent JSON Schemas.
 *
 * Reads Effect `SchemaAST`, `Expr.refinementsOf` and `Domain.domainOf`
 * directly — no interpreter interface in between.
 */
import { Match, Option, Schema, SchemaAST } from 'effect'
import { domainOfAst, type DomainMetadata } from './domain/annotation.js'
import * as Expr from './expr.js'
import { isIntCheck } from './intCheck.js'
import type { Fn, FnSpec, ParamSchemas } from './fn.js'
import * as Node from './node.js'
import { optionInner } from './path.js'

export interface FieldSpec {
  readonly name: string
  readonly kind:
    | 'integer'
    | 'number'
    | 'string'
    | 'boolean'
    | 'enum'
    | 'array'
    | 'object'
    | 'unknown'
  /** The key may be left out (`Schema.optional`, `Schema.optionalKey`). */
  readonly optional: boolean
  readonly nullable: boolean
  /**
   * The tightest lower and upper bounds: at most one of `min` and
   * `exclusiveMin` is set, and at most one of `max` and `exclusiveMax`.
   */
  readonly min: Option.Option<number>
  readonly max: Option.Option<number>
  readonly exclusiveMin: Option.Option<number>
  readonly exclusiveMax: Option.Option<number>
  readonly literals: Option.Option<ReadonlyArray<string | number | boolean>>
  readonly domain: Option.Option<DomainMetadata>
  readonly title: Option.Option<string>
  readonly description: Option.Option<string>
}

type Bounds = Pick<FieldSpec, 'min' | 'max' | 'exclusiveMin' | 'exclusiveMax'>
type BoundOp = 'ord.gte' | 'ord.gt' | 'ord.lte' | 'ord.lt'

const unbounded: Bounds = {
  min: Option.none(),
  max: Option.none(),
  exclusiveMin: Option.none(),
  exclusiveMax: Option.none(),
}

const tighter = (
  prev: Option.Option<number>,
  value: number,
  pick: (a: number, b: number) => number,
): Option.Option<number> =>
  Option.some(Option.match(prev, { onNone: () => value, onSome: p => pick(p, value) }))

const addBound = (bounds: Bounds, op: BoundOp, value: number): Bounds => {
  switch (op) {
    case 'ord.gte':
      return { ...bounds, min: tighter(bounds.min, value, Math.max) }
    case 'ord.gt':
      return { ...bounds, exclusiveMin: tighter(bounds.exclusiveMin, value, Math.max) }
    case 'ord.lte':
      return { ...bounds, max: tighter(bounds.max, value, Math.min) }
    case 'ord.lt':
      return { ...bounds, exclusiveMax: tighter(bounds.exclusiveMax, value, Math.min) }
  }
}

/** One bound per side: an exclusive bound at or past the inclusive one implies it, and the reverse. */
const tightest = ({ min, exclusiveMin, max, exclusiveMax }: Bounds): Bounds => {
  const lowExclusive = Option.isSome(min) && Option.isSome(exclusiveMin)
  const keepExclusiveMin = lowExclusive && exclusiveMin.value >= min.value
  const highExclusive = Option.isSome(max) && Option.isSome(exclusiveMax)
  const keepExclusiveMax = highExclusive && exclusiveMax.value <= max.value
  return {
    min: keepExclusiveMin ? Option.none() : min,
    exclusiveMin: lowExclusive && !keepExclusiveMin ? Option.none() : exclusiveMin,
    max: keepExclusiveMax ? Option.none() : max,
    exclusiveMax: highExclusive && !keepExclusiveMax ? Option.none() : exclusiveMax,
  }
}

const flipped: Readonly<Record<BoundOp, BoundOp>> = {
  'ord.gte': 'ord.lte',
  'ord.gt': 'ord.lt',
  'ord.lte': 'ord.gte',
  'ord.lt': 'ord.gt',
}

const isBoundOp = (id: string): id is BoundOp => id in flipped

/** Add the bounds that conjuncts of `rules` (`$.x >= 0` or `0 <= $.x`) put on the path `at`. */
const boundsAt = (
  bounds: Bounds,
  rules: ReadonlyArray<Node.Node>,
  at: ReadonlyArray<string>,
): Bounds => {
  const isAt = (node: Node.Node) =>
    Node.$is('Path')(node) &&
    node.bound === undefined &&
    node.segments.length === at.length &&
    node.segments.every((segment, i) => segment === at[i])
  const numberOf = (node: Node.Node): Option.Option<number> =>
    Node.$is('Lit')(node) && typeof node.value === 'number'
      ? Option.some(node.value)
      : Option.none()
  const visit = (acc: Bounds, node: Node.Node): Bounds => {
    if (!Node.$is('Call')(node)) return acc
    const [a, b] = node.args
    if (a === undefined || b === undefined) return acc
    if (node.op.id === 'bool.and') return visit(visit(acc, a), b)
    const op = node.op.id
    if (!isBoundOp(op)) return acc
    if (isAt(a)) {
      return Option.match(numberOf(b), { onNone: () => acc, onSome: v => addBound(acc, op, v) })
    }
    if (isAt(b)) {
      return Option.match(numberOf(a), {
        onNone: () => acc,
        onSome: v => addBound(acc, flipped[op], v),
      })
    }
    return acc
  }
  return rules.reduce(visit, bounds)
}

const ruleNodes = (schema: Schema.Top): ReadonlyArray<Node.Node> =>
  Expr.refinementsOf(schema).map(r => r.node)

const scalarLiteral = (ast: SchemaAST.AST): Option.Option<string | number | boolean> =>
  SchemaAST.isLiteral(ast) &&
  (typeof ast.literal === 'string' ||
    typeof ast.literal === 'number' ||
    typeof ast.literal === 'boolean')
    ? Option.some(ast.literal)
    : Option.none()

const kindOf = (ast: SchemaAST.AST): FieldSpec['kind'] => {
  if (SchemaAST.isNumber(ast)) return (ast.checks ?? []).some(isIntCheck) ? 'integer' : 'number'
  if (SchemaAST.isString(ast)) return 'string'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  if (SchemaAST.isArrays(ast)) return 'array'
  if (SchemaAST.isObjects(ast)) return 'object'
  return 'unknown'
}

const stringAnnotation = (
  ast: SchemaAST.AST,
  key: 'title' | 'description',
): Option.Option<string> => {
  if (ast.checks !== undefined) {
    for (let i = ast.checks.length - 1; i >= 0; i--) {
      const value = ast.checks[i]!.annotations?.[key]
      if (typeof value === 'string') return Option.some(value)
    }
  }
  const direct = ast.annotations?.[key]
  return typeof direct === 'string' ? Option.some(direct) : Option.none()
}

/** A field's spec, the AST left once `null` and `undefined` are taken out, and its path. */
interface Field {
  readonly spec: FieldSpec
  readonly inner: SchemaAST.AST
  readonly at: ReadonlyArray<string>
}

const unwrapNullish = (
  ast: SchemaAST.AST,
): {
  readonly inner: SchemaAST.AST
  readonly nullable: boolean
  readonly members: ReadonlyArray<SchemaAST.AST>
} => {
  let nullable = false
  let current = ast
  while (true) {
    const opt = optionInner(current)
    if (Option.isSome(opt)) {
      nullable = true
      current = opt.value
      continue
    }
    if (SchemaAST.isUnion(current)) {
      if (current.types.some(SchemaAST.isNull)) nullable = true
      const present = current.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
      if (present.length === 1) {
        current = present[0]!
        continue
      }
      return { inner: current, nullable, members: present }
    }
    return { inner: current, nullable, members: [current] }
  }
}

const readField = (
  name: string,
  ast: SchemaAST.AST,
  optional: boolean,
  rules: ReadonlyArray<Node.Node>,
  at: ReadonlyArray<string>,
): Field => {
  const { inner, nullable, members } = unwrapNullish(ast)
  const literals = members.flatMap(member => Option.toArray(scalarLiteral(member)))
  const isEnum = members.length > 0 && literals.length === members.length
  // A check on a `NullOr` or `optional` member sits outside the parent's rules, so read it here.
  const ownRules = ruleNodes(Schema.make<Schema.Top>(inner))
  const bounds = tightest(boundsAt(boundsAt(unbounded, ownRules, []), rules, at))
  return {
    spec: {
      name,
      kind: isEnum ? 'enum' : members.length === 1 ? kindOf(inner) : 'unknown',
      optional,
      nullable,
      ...bounds,
      literals: isEnum ? Option.some(literals) : Option.none(),
      domain: Option.orElse(domainOfAst(ast), () => domainOfAst(inner)),
      title: Option.orElse(stringAnnotation(ast, 'title'), () => stringAnnotation(inner, 'title')),
      description: Option.orElse(stringAnnotation(ast, 'description'), () =>
        stringAnnotation(inner, 'description'),
      ),
    },
    inner,
    at,
  }
}

const fieldsOf = (
  ast: SchemaAST.AST,
  rules: ReadonlyArray<Node.Node>,
  at: ReadonlyArray<string>,
): ReadonlyArray<Field> =>
  SchemaAST.isObjects(ast)
    ? ast.propertySignatures.flatMap(prop =>
        typeof prop.name === 'string'
          ? [
              readField(prop.name, prop.type, SchemaAST.isOptional(prop.type), rules, [
                ...at,
                prop.name,
              ]),
            ]
          : [],
      )
    : [readField('$', ast, false, rules, at)]

/**
 * Extract per-field kind, optionality, nullability, tightest bounds, enum
 * literals, and domain metadata from a struct Schema (a non-struct Schema reads
 * as one field named `$`).
 */
export const fieldSpecs = <S extends Schema.Top>(schema: S): ReadonlyArray<FieldSpec> =>
  fieldsOf(schema.ast, ruleNodes(schema), []).map(field => field.spec)

const objectJson = (
  fields: ReadonlyArray<Field>,
  rules: ReadonlyArray<Node.Node>,
): Record<string, unknown> => ({
  type: 'object',
  properties: Object.fromEntries(fields.map(field => [field.spec.name, fieldJson(field, rules)])),
  required: fields.filter(field => !field.spec.optional).map(field => field.spec.name),
  additionalProperties: false,
})

const enumType = (literals: ReadonlyArray<string | number | boolean>): string =>
  literals.every(v => typeof v === 'number')
    ? 'number'
    : literals.every(v => typeof v === 'boolean')
      ? 'boolean'
      : 'string'

/** The field's shape; an unknown kind claims no `type`. */
const shapeJson = (field: Field, rules: ReadonlyArray<Node.Node>): Record<string, unknown> => {
  const { spec, inner } = field
  const typed = (type: string) => ({ type: spec.nullable ? [type, 'null'] : type })
  switch (spec.kind) {
    case 'unknown':
      return {}
    case 'enum': {
      const literals = Option.getOrElse(spec.literals, () => [])
      // JSON Schema's `enum` is checked beside `type`: without `null` here no null validates.
      return { ...typed(enumType(literals)), enum: spec.nullable ? [...literals, null] : literals }
    }
    case 'array': {
      // Only a homogeneous array (`Schema.Array`) has one item shape to state.
      const item =
        SchemaAST.isArrays(inner) && inner.elements.length === 0 && inner.rest.length === 1
          ? Option.some(inner.rest[0]!)
          : Option.none()
      return Option.match(item, {
        onNone: () => typed('array'),
        onSome: ast => ({
          ...typed('array'),
          items: fieldJson(readField('', ast, false, [], []), []),
        }),
      })
    }
    case 'object':
      // A record's keys are open, so only a struct without index signatures lists its properties.
      return SchemaAST.isObjects(inner) && inner.indexSignatures.length === 0
        ? { ...objectJson(fieldsOf(inner, rules, field.at), rules), ...typed('object') }
        : typed('object')
    case 'integer':
    case 'number':
    case 'string':
    case 'boolean':
      return typed(spec.kind)
  }
}

const fieldJson = (field: Field, rules: ReadonlyArray<Node.Node>): Record<string, unknown> => {
  const { spec } = field
  const json = shapeJson(field, rules)
  if (Option.isSome(spec.min)) json['minimum'] = spec.min.value
  if (Option.isSome(spec.max)) json['maximum'] = spec.max.value
  if (Option.isSome(spec.exclusiveMin)) json['exclusiveMinimum'] = spec.exclusiveMin.value
  if (Option.isSome(spec.exclusiveMax)) json['exclusiveMaximum'] = spec.exclusiveMax.value
  if (Option.isSome(spec.domain)) json['x-metakit-domain'] = spec.domain.value
  if (Option.isSome(spec.title)) json['title'] = spec.title.value
  if (Option.isSome(spec.description)) json['description'] = spec.description.value
  return json
}

/**
 * Generate a JSON Schema object enriched with `Expr.refine` bounds,
 * `title`/`description` annotations, and `@doeixd/metakit/domain` metadata
 * (`x-metakit-domain`). Arrays state their item shape and nested structs their
 * properties; `required` lists only keys that may not be left out.
 */
export const toJsonSchema = <S extends Schema.Top>(
  schema: S,
): Readonly<Record<string, unknown>> => {
  const rules = ruleNodes(schema)
  const json = objectJson(fieldsOf(schema.ast, rules, []), rules)
  const title = stringAnnotation(schema.ast, 'title')
  const description = stringAnnotation(schema.ast, 'description')
  if (Option.isSome(title)) json['title'] = title.value
  if (Option.isSome(description)) json['description'] = description.value
  return json
}

const valueJsonSchema = (schema: Schema.Top): Readonly<Record<string, unknown>> => {
  const rules = ruleNodes(schema)
  return fieldJson(readField('$', schema.ast, false, rules, []), rules)
}

/** Inspected metadata for a `@doeixd/metakit/fn` `Fn` or `FnSpec` (forms, docs, agent tools). */
export interface FnSpecInfo {
  readonly params: ReadonlyArray<FieldSpec>
  readonly paramsJsonSchema: Readonly<Record<string, unknown>>
  /** Field specs of the return Schema (one `$` entry for a scalar, every field for a struct). */
  readonly returns: Option.Option<ReadonlyArray<FieldSpec>>
  /** JSON Schema of the return value itself (scalar schema directly, or object schema for a struct). */
  readonly returnsJsonSchema: Option.Option<Readonly<Record<string, unknown>>>
  readonly whereCount: number
  /** True when any postcondition exists directly on the function or in its carried composition obligations. */
  readonly hasEnsures: boolean
  /** Total postconditions directly on the function and in its carried composition obligations. */
  readonly ensuresCount: number
}

/** Extract parameter specs, JSON Schemas, return metadata, and contract counts from a `Fn` or `FnSpec`. */
export const fn = <P extends ParamSchemas, R>(target: Fn<P, R> | FnSpec<P, R>): FnSpecInfo => {
  const obligationEnsuresCount = Match.valueTags(target, {
    Fn: f => f.obligations.reduce((sum, ob) => sum + ob.ensures.length, 0),
    FnSpec: () => 0,
  })
  const ensuresCount = target.ensuresClauses.length + obligationEnsuresCount
  return {
    params: fieldSpecs(target.paramsSchema),
    paramsJsonSchema: toJsonSchema(target.paramsSchema),
    returns: Option.map(target.returnSchema, s => fieldSpecs(s)),
    returnsJsonSchema: Option.map(target.returnSchema, valueJsonSchema),
    whereCount: target.whereClauses.length,
    hasEnsures: ensuresCount > 0,
    ensuresCount,
  }
}
