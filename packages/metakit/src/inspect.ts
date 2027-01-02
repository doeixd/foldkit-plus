/**
 * Schema inspector (`@doeixd/metakit/inspect`) for forms, data grids, CMS fields, and
 * AI agent JSON Schemas.
 *
 * Reads Effect `SchemaAST`, `Expr.refinementsOf` and `Domain.domainOf`
 * directly — no interpreter interface in between.
 */
import { nodeOf } from './term.js'
import { Match, Option, Schema, SchemaAST } from 'effect'
import { DOMAIN_ANNOTATION_KEY, domainOfAst, type DomainMetadata } from './domain/annotation.js'
import * as Expr from './expr.js'
import { isIntCheck } from './intCheck.js'
import type { Fn, FnSpec, ParamSchemas } from './fn.js'
import * as Node from './node.js'
import { optionInner, readerAst } from './path.js'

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
  readonly examples: Option.Option<ReadonlyArray<unknown>>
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
  Expr.refinementsOf(schema).map(r => nodeOf(r))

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
  const fromChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): Option.Option<string> => {
    for (let i = checks.length - 1; i >= 0; i--) {
      const check = checks[i]!
      const value = check.annotations?.[key]
      if (typeof value === 'string') return Option.some(value)
      if (check._tag === 'FilterGroup') {
        const nested = fromChecks(check.checks)
        if (Option.isSome(nested)) return nested
      }
    }
    return Option.none()
  }
  if (ast.checks !== undefined) {
    const found = fromChecks(ast.checks)
    if (Option.isSome(found)) return found
  }
  const direct = ast.annotations?.[key]
  return typeof direct === 'string' ? Option.some(direct) : Option.none()
}

const examplesAnnotation = (ast: SchemaAST.AST): Option.Option<ReadonlyArray<unknown>> => {
  const fromChecks = (
    checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  ): Option.Option<ReadonlyArray<unknown>> => {
    for (let i = checks.length - 1; i >= 0; i--) {
      const check = checks[i]!
      const value = check.annotations?.examples
      if (Array.isArray(value) && value.length > 0) return Option.some(value)
      if (check._tag === 'FilterGroup') {
        const nested = fromChecks(check.checks)
        if (Option.isSome(nested)) return nested
      }
    }
    return Option.none()
  }
  if (ast.checks !== undefined) {
    const found = fromChecks(ast.checks)
    if (Option.isSome(found)) return found
  }
  const direct = ast.annotations?.examples
  return Array.isArray(direct) && direct.length > 0 ? Option.some(direct) : Option.none()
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
    // A keyed list is read as the list of its rows, as a path to it reads it.
    current = readerAst(current)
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
): FieldSpec => {
  const { inner, nullable, members } = unwrapNullish(ast)
  const literals = members.flatMap(member => Option.toArray(scalarLiteral(member)))
  const isEnum = members.length > 0 && literals.length === members.length
  // A check on a `NullOr` or `optional` member sits outside the parent's rules, so read it here.
  const ownRules = ruleNodes(Schema.make<Schema.Top>(inner))
  const bounds = tightest(boundsAt(boundsAt(unbounded, ownRules, []), rules, at))
  return {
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
    examples: Option.orElse(examplesAnnotation(ast), () => examplesAnnotation(inner)),
  }
}

/**
 * Extract per-field kind, optionality, nullability, tightest bounds, enum
 * literals, domain metadata, and title/description/examples annotations from a
 * struct Schema (a non-struct Schema reads as one field named `$`).
 */
export const fieldSpecs = <S extends Schema.Top>(schema: S): ReadonlyArray<FieldSpec> => {
  const rules = ruleNodes(schema)
  return SchemaAST.isObjects(schema.ast)
    ? schema.ast.propertySignatures.flatMap(prop =>
        typeof prop.name === 'string'
          ? [readField(prop.name, prop.type, SchemaAST.isOptional(prop.type), rules, [prop.name])]
          : [],
      )
    : [readField('$', schema.ast, false, rules, [])]
}

const JSON_SCHEMA_DOMAIN_KEY = 'x-metakit-domain' as const

const jsonSchemaOptions = {
  onExcessProperty: 'error' as const,
  includeAnnotationKey: (key: string): boolean =>
    key === DOMAIN_ANNOTATION_KEY || key === JSON_SCHEMA_DOMAIN_KEY,
}

const SCHEMA_MAP_KEYS = new Set([
  'properties',
  '$defs',
  'definitions',
  'patternProperties',
  'dependentSchemas',
])
const SCHEMA_ARRAY_KEYS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems'])
const SCHEMA_VALUE_KEYS = new Set([
  'items',
  'additionalProperties',
  'not',
  'if',
  'then',
  'else',
  'contains',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties',
])

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const normalizeSchemaMap = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    setOwn(out, key, normalizeSchemaNode(entry))
  }
  return out
}

const normalizeSchemaNode = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  const hasExplicitDomain = Object.hasOwn(record, JSON_SCHEMA_DOMAIN_KEY)
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (key === DOMAIN_ANNOTATION_KEY) {
      if (!hasExplicitDomain) setOwn(out, JSON_SCHEMA_DOMAIN_KEY, entry)
      continue
    }
    if (SCHEMA_MAP_KEYS.has(key)) {
      setOwn(out, key, normalizeSchemaMap(entry))
    } else if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(entry)) {
      setOwn(out, key, entry.map(normalizeSchemaNode))
    } else if (SCHEMA_VALUE_KEYS.has(key)) {
      setOwn(out, key, normalizeSchemaNode(entry))
    } else {
      setOwn(out, key, entry)
    }
  }
  if (!Object.hasOwn(out, JSON_SCHEMA_DOMAIN_KEY) && Array.isArray(out['allOf'])) {
    for (const branch of out['allOf']) {
      if (
        branch !== null &&
        typeof branch === 'object' &&
        Object.hasOwn(branch, JSON_SCHEMA_DOMAIN_KEY)
      ) {
        setOwn(
          out,
          JSON_SCHEMA_DOMAIN_KEY,
          (branch as Record<string, unknown>)[JSON_SCHEMA_DOMAIN_KEY],
        )
      }
    }
  }
  return out
}

const readJsonBounds = (node: Record<string, unknown>): Bounds => {
  let acc = unbounded
  const absorb = (obj: Record<string, unknown>): void => {
    if (typeof obj['minimum'] === 'number') acc = addBound(acc, 'ord.gte', obj['minimum'])
    if (typeof obj['exclusiveMinimum'] === 'number')
      acc = addBound(acc, 'ord.gt', obj['exclusiveMinimum'])
    if (typeof obj['maximum'] === 'number') acc = addBound(acc, 'ord.lte', obj['maximum'])
    if (typeof obj['exclusiveMaximum'] === 'number')
      acc = addBound(acc, 'ord.lt', obj['exclusiveMaximum'])
  }
  absorb(node)
  if (Array.isArray(node['allOf'])) {
    for (const branch of node['allOf']) {
      if (branch !== null && typeof branch === 'object') absorb(branch as Record<string, unknown>)
    }
  }
  return acc
}

const tightenNumericNode = (node: Record<string, unknown>, extra: Bounds): void => {
  const hasLow = Option.isSome(extra.min) || Option.isSome(extra.exclusiveMin)
  const hasHigh = Option.isSome(extra.max) || Option.isSome(extra.exclusiveMax)
  if (!hasLow && !hasHigh) return
  if (node['type'] === 'integer' || node['type'] === 'number') {
    let combined = readJsonBounds(node)
    if (Option.isSome(extra.min)) combined = addBound(combined, 'ord.gte', extra.min.value)
    if (Option.isSome(extra.exclusiveMin))
      combined = addBound(combined, 'ord.gt', extra.exclusiveMin.value)
    if (Option.isSome(extra.max)) combined = addBound(combined, 'ord.lte', extra.max.value)
    if (Option.isSome(extra.exclusiveMax))
      combined = addBound(combined, 'ord.lt', extra.exclusiveMax.value)
    const merged = tightest(combined)
    if (hasLow) {
      delete node['minimum']
      delete node['exclusiveMinimum']
      if (Option.isSome(merged.min)) setOwn(node, 'minimum', merged.min.value)
      if (Option.isSome(merged.exclusiveMin))
        setOwn(node, 'exclusiveMinimum', merged.exclusiveMin.value)
    }
    if (hasHigh) {
      delete node['maximum']
      delete node['exclusiveMaximum']
      if (Option.isSome(merged.max)) setOwn(node, 'maximum', merged.max.value)
      if (Option.isSome(merged.exclusiveMax))
        setOwn(node, 'exclusiveMaximum', merged.exclusiveMax.value)
    }
    return
  }
  if (Array.isArray(node['anyOf'])) {
    for (const branch of node['anyOf']) {
      if (branch !== null && typeof branch === 'object') {
        tightenNumericNode(branch as Record<string, unknown>, extra)
      }
    }
  }
}

const applyStructBounds = (
  node: Record<string, unknown>,
  ast: SchemaAST.AST,
  rules: ReadonlyArray<Node.Node>,
  at: ReadonlyArray<string>,
): void => {
  if (!SchemaAST.isObjects(ast)) return
  const props = node['properties']
  if (props === null || typeof props !== 'object' || Array.isArray(props)) return
  const propMap = props as Record<string, unknown>
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string' || !Object.hasOwn(propMap, prop.name)) continue
    const propNode = propMap[prop.name]
    if (propNode === null || typeof propNode !== 'object' || Array.isArray(propNode)) continue
    const path = [...at, prop.name]
    const extra = tightest(boundsAt(unbounded, rules, path))
    tightenNumericNode(propNode as Record<string, unknown>, extra)
    const inner = unwrapNullish(prop.type).inner
    if (SchemaAST.isObjects(inner)) {
      const target = propNode as Record<string, unknown>
      if (target['type'] === 'object') {
        applyStructBounds(target, inner, rules, path)
      } else if (Array.isArray(target['anyOf'])) {
        for (const branch of target['anyOf']) {
          if (branch !== null && typeof branch === 'object') {
            applyStructBounds(branch as Record<string, unknown>, inner, rules, path)
          }
        }
      }
    }
  }
}

/**
 * Generate a JSON Schema Draft 2020-12 object via Effect's
 * `Schema.toJsonSchemaDocument`, preserving `Expr.refine` numeric bounds
 * (including struct-level per-field bounds tightened against Effect's bounds),
 * `title`/`description`/`examples` annotations, `@doeixd/metakit/domain`
 * metadata (`x-metakit-domain`), and `$defs` when referenced definitions exist.
 */
export const toJsonSchema = <S extends Schema.Top>(
  schema: S,
): Readonly<Record<string, unknown>> => {
  const doc = Schema.toJsonSchemaDocument(schema, jsonSchemaOptions)
  const root = normalizeSchemaNode(doc.schema) as Record<string, unknown>
  const rules = ruleNodes(schema)
  if (rules.length > 0) applyStructBounds(root, schema.ast, rules, [])
  if (Object.keys(doc.definitions).length > 0) {
    return { ...root, $defs: normalizeSchemaMap(doc.definitions) }
  }
  return root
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
    returnsJsonSchema: Option.map(target.returnSchema, toJsonSchema),
    whereCount: target.whereClauses.length,
    hasEnsures: ensuresCount > 0,
    ensuresCount,
  }
}
