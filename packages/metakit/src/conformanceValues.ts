/**
 * Schema-driven value generation with row-78 adversarial shape injections
 * and explicit reporting of `Arbitrary` failures.
 */
import { Effect, Option, Predicate, Result, Schema, SchemaAST } from 'effect'
import * as Arbitrary from 'effect/Arbitrary'
import { Facts } from './build.js'
import { shapes } from './conformanceShapes.js'
import { isHeldList, keyedListOf, optionInner } from './path.js'

/** Options for {@link valuesForSchema}. */
export interface ValuesOptions {
  readonly seed?: number
  readonly count?: number
  readonly size?: number
  readonly maxDiscards?: number
}

/** Values drawn for a Schema, with per-shape injection counts and any `Arbitrary` failure. */
export interface ValuesReport<A> {
  readonly values: ReadonlyArray<A>
  readonly drawnShapes: Readonly<Record<string, number>>
  readonly arbitraryError: Option.Option<string>
}

interface Candidate {
  readonly value: unknown
  readonly shapes: ReadonlyArray<string>
}

const MAX_DEPTH = 6
const DEFAULT_SEED = 1
const DEFAULT_COUNT = 24
const DEFAULT_SIZE = 10

/** Deterministic structural key distinguishing `-0`, `NaN`, infinities, `Option`, `Date`, `RegExp`, `Set`, `Map`, arrays and structs. */
const valueKey = (value: unknown): string => {
  if (value === null) return 'null'
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return 'num:-0'
    if (Number.isNaN(value)) return 'num:NaN'
    return `num:${String(value)}`
  }
  if (typeof value === 'string') return `str:${JSON.stringify(value)}`
  if (typeof value !== 'object') return `${typeof value}:${String(value)}`
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => 'opt:none',
      onSome: inner => `opt:some(${valueKey(inner)})`,
    })
  }
  if (value instanceof Date) {
    return `date:${Number.isNaN(value.getTime()) ? 'NaN' : value.getTime()}`
  }
  if (value instanceof RegExp) return `re:${value.source}/${value.flags}`
  if (value instanceof Set) {
    return `set:[${Array.from(value, valueKey).sort().join(',')}]`
  }
  if (value instanceof Map) {
    const entries = Array.from(value.entries(), ([k, v]) => `${valueKey(k)}=>${valueKey(v)}`).sort()
    return `map:{${entries.join(',')}}`
  }
  if (Array.isArray(value)) return `[${value.map(valueKey).join(',')}]`
  const record = value as Record<string, unknown>
  const entries = Object.keys(record)
    .sort()
    .map(key => `${JSON.stringify(key)}:${valueKey(record[key])}`)
  return `{${entries.join(',')}}`
}

const checksOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Check<unknown>> =>
  'checks' in ast && Array.isArray(ast.checks) ? ast.checks : []

const directExamplesOfAst = (ast: SchemaAST.AST): ReadonlyArray<unknown> => {
  const out: Array<unknown> = []
  const visitChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
    for (let i = checks.length - 1; i >= 0; i--) {
      const check = checks[i]!
      const ex = check.annotations?.examples
      if (Array.isArray(ex)) out.push(...ex)
      if (check._tag === 'FilterGroup') visitChecks(check.checks)
    }
  }
  visitChecks(checksOf(ast))
  const direct = ast.annotations?.examples
  if (Array.isArray(direct)) out.push(...direct)
  return out
}

const examplesOfAst = (ast: SchemaAST.AST): ReadonlyArray<unknown> => {
  const direct = directExamplesOfAst(ast)
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    return [...direct, ...examplesOfAst(inner.value).map(Option.some)]
  }
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
    if (present.length === 1) {
      return [...direct, ...examplesOfAst(present[0]!)]
    }
  }
  return direct
}

const structFieldExamples = (ast: SchemaAST.AST, fallbackBase: unknown): ReadonlyArray<unknown> => {
  if (!SchemaAST.isObjects(ast)) return []
  const fieldExamples: Array<readonly [string, ReadonlyArray<unknown>]> = []
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const validEx = examplesOfAst(prop.type).filter(Schema.is(Schema.make(prop.type)))
    if (validEx.length > 0) fieldExamples.push([prop.name, validEx])
  }
  if (fieldExamples.length === 0) return []
  const baseObj: Record<string, unknown> =
    fallbackBase !== null && typeof fallbackBase === 'object' && !Array.isArray(fallbackBase)
      ? { ...(fallbackBase as Record<string, unknown>) }
      : (synthesizeBase(ast, 0) as Record<string, unknown>)
  const combined: Record<string, unknown> = { ...baseObj }
  for (const [name, ex] of fieldExamples) combined[name] = ex[0]
  const out: Array<unknown> = [combined]
  for (const [name, ex] of fieldExamples) {
    for (let i = 1; i < ex.length; i++) {
      out.push({ ...combined, [name]: ex[i] })
    }
  }
  return out
}

const stepIn = (bound: number, dir: 1 | -1, isInt: boolean): number =>
  isInt
    ? bound + dir
    : bound + dir * Math.max(Number.MIN_VALUE, Math.abs(bound) * Number.EPSILON * 2)

/** Numeric boundary values read from standard check annotations on `ast`. */
const numericCheckBounds = (ast: SchemaAST.AST): ReadonlyArray<number> => {
  const isInt = Facts.isInteger(ast)
  const bounds: Array<number> = []
  const visit = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
    for (const check of checks) {
      if (check._tag === 'FilterGroup') {
        visit(check.checks)
        continue
      }
      const rep = check.annotations?.representation
      if (!Predicate.isObject(rep) || !Predicate.isObject(rep.payload)) continue
      const payload = rep.payload as Record<string, unknown>
      const min = payload['minimum']
      const exMin = payload['exclusiveMinimum']
      const max = payload['maximum']
      const exMax = payload['exclusiveMaximum']
      if (typeof min === 'number') {
        bounds.push(
          rep.id === 'effect/schema/isGreaterThan' || exMin === true ? stepIn(min, 1, isInt) : min,
        )
      }
      if (typeof exMin === 'number') bounds.push(stepIn(exMin, 1, isInt))
      if (typeof max === 'number') {
        bounds.push(
          rep.id === 'effect/schema/isLessThan' || exMax === true ? stepIn(max, -1, isInt) : max,
        )
      }
      if (typeof exMax === 'number') bounds.push(stepIn(exMax, -1, isInt))
    }
  }
  visit(checksOf(ast))
  return bounds
}

const minLengthOf = (ast: SchemaAST.AST): number => {
  let minLen = 0
  const visit = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
    for (const check of checks) {
      const rep = check.annotations?.representation
      if (Predicate.isObject(rep) && Predicate.isObject(rep.payload)) {
        const payload = rep.payload as Record<string, unknown>
        for (const key of ['minLength', 'minCodePoints', 'minimum'] as const) {
          const min = payload[key]
          if (typeof min === 'number' && Number.isFinite(min) && min > minLen) minLen = min
        }
      }
      if (check._tag === 'FilterGroup') {
        visit(check.checks)
      }
    }
  }
  visit(checksOf(ast))
  return minLen
}

/** The value a keyed list's Schema decodes from `rows`: none where the rows are no list it admits (a key two rows hold). */
const heldOf = (ast: SchemaAST.AST, rows: unknown): Option.Option<unknown> =>
  Schema.decodeUnknownOption(Schema.make<Schema.Codec<unknown>>(ast))(rows)

/** Synthesize a simple deterministic fallback value for `ast` when no sampled base is available. */
const synthesizeBase = (ast: SchemaAST.AST, depth: number): unknown => {
  if (depth > MAX_DEPTH) return undefined
  const held = keyedListOf(ast)
  if (Option.isSome(held)) {
    return Option.getOrUndefined(heldOf(ast, synthesizeBase(held.value.list, depth + 1)))
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return Option.none()
  if (SchemaAST.isLiteral(ast)) return ast.literal
  if (SchemaAST.isNull(ast)) return null
  if (SchemaAST.isUndefined(ast)) return undefined
  if (SchemaAST.isBoolean(ast)) return false
  if (SchemaAST.isNumber(ast)) {
    const bounds = numericCheckBounds(ast)
    return bounds.length > 0 ? bounds[0] : 0
  }
  if (SchemaAST.isString(ast)) {
    const minLen = minLengthOf(ast)
    return minLen > 0 ? 'a'.repeat(minLen) : ''
  }
  if (SchemaAST.isArrays(ast)) {
    const fixed = ast.elements.map(elem => synthesizeBase(elem, depth + 1))
    const minLen = minLengthOf(ast)
    if (fixed.length < minLen && ast.rest.length > 0) {
      const fill = synthesizeBase(ast.rest[0]!, depth + 1)
      while (fixed.length < minLen) fixed.push(fill)
    }
    return fixed
  }
  if (SchemaAST.isObjects(ast)) {
    const obj: Record<string, unknown> = {}
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      if (SchemaAST.isOptional(prop.type)) continue
      obj[prop.name] = synthesizeBase(prop.type, depth + 1)
    }
    return obj
  }
  if (SchemaAST.isUnion(ast)) {
    return ast.types.length > 0 ? synthesizeBase(ast.types[0]!, depth + 1) : undefined
  }
  if (SchemaAST.isSuspend(ast)) return synthesizeBase(ast.thunk(), depth + 1)
  return undefined
}

const numberCandidates = (ast: SchemaAST.AST): ReadonlyArray<Candidate> => {
  const max = Number.MAX_SAFE_INTEGER
  const list: Array<Candidate> = [
    { value: 0, shapes: ['zero'] },
    { value: -0, shapes: ['negativeZero'] },
    { value: Number.NaN, shapes: ['nonFinite'] },
    { value: Number.POSITIVE_INFINITY, shapes: ['nonFinite'] },
    { value: Number.NEGATIVE_INFINITY, shapes: ['nonFinite'] },
    { value: max, shapes: ['safeRangeEnd'] },
    { value: Number.MIN_SAFE_INTEGER, shapes: ['safeRangeEnd'] },
    { value: max + 1, shapes: ['pastSafeRange'] },
    { value: -(max + 1), shapes: ['pastSafeRange'] },
    { value: 1e-200, shapes: ['tinyFloat'] },
    { value: -1e-200, shapes: ['tinyFloat'] },
  ]
  for (const bound of numericCheckBounds(ast)) {
    list.push({ value: bound, shapes: ['checkBound'] })
  }
  return list
}

const stringCandidates: ReadonlyArray<Candidate> = [
  { value: '', shapes: ['emptyText'] },
  { value: 'a\u0000b', shapes: ['nulText'] },
  { value: '\uD800', shapes: ['loneSurrogate'] },
  { value: shapes.controlText.values[0], shapes: ['controlText'] },
  { value: 'a.b', shapes: ['dottedKey'] },
  { value: ' a ', shapes: ['paddedText'] },
]

/** Walk `ast` and produce targeted adversarial candidates at every reachable position. */
const generateInjections = (
  ast: SchemaAST.AST,
  baseValue: unknown,
  depth: number,
): ReadonlyArray<Candidate> => {
  if (depth > MAX_DEPTH) return []

  // A keyed list is a list of rows held as a `Keyed`: the list's candidates, each one decoded.
  const held = keyedListOf(ast)
  if (Option.isSome(held)) {
    const rows = isHeldList(baseValue) ? baseValue.toArray() : undefined
    return generateInjections(held.value.list, rows, depth).flatMap(candidate =>
      Option.match(heldOf(ast, candidate.value), {
        onNone: () => [],
        onSome: value => [{ value, shapes: candidate.shapes }],
      }),
    )
  }

  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    const innerBase =
      Option.isOption(baseValue) && Option.isSome(baseValue) ? baseValue.value : undefined
    const innerCandidates = generateInjections(inner.value, innerBase, depth + 1)
    return [
      { value: Option.none(), shapes: ['optionNone'] },
      ...innerCandidates.map(c => ({
        value: Option.some(c.value),
        shapes: ['optionSome', ...c.shapes],
      })),
    ]
  }

  if (SchemaAST.isNumber(ast)) return numberCandidates(ast)
  if (SchemaAST.isString(ast)) return stringCandidates
  if (SchemaAST.isBoolean(ast)) {
    return [
      { value: true, shapes: ['booleanValue'] },
      { value: false, shapes: ['booleanValue'] },
    ]
  }
  if (SchemaAST.isNull(ast)) return [{ value: null, shapes: ['nullValue'] }]
  if (SchemaAST.isUndefined(ast)) return [{ value: undefined, shapes: ['undefinedValue'] }]
  if (SchemaAST.isLiteral(ast)) return [{ value: ast.literal, shapes: ['literalValue'] }]
  if (SchemaAST.isSuspend(ast)) return generateInjections(ast.thunk(), baseValue, depth + 1)

  if (SchemaAST.isUnion(ast)) {
    const nonNullCount = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    ).length
    const isMultiVariant = nonNullCount > 1
    const out: Array<Candidate> = []
    for (const member of ast.types) {
      if (SchemaAST.isNull(member)) {
        out.push({ value: null, shapes: ['nullValue'] })
        continue
      }
      if (SchemaAST.isUndefined(member)) {
        out.push({ value: undefined, shapes: ['undefinedValue'] })
        continue
      }
      const memberIs = Schema.is(Schema.make(member))
      const memberBase = baseValue !== undefined && memberIs(baseValue) ? baseValue : undefined
      const memberCandidates = generateInjections(member, memberBase, depth + 1)
      for (const c of memberCandidates) {
        out.push(isMultiVariant ? { value: c.value, shapes: ['unionVariant', ...c.shapes] } : c)
      }
    }
    return out
  }

  if (SchemaAST.isArrays(ast)) {
    if (ast.elements.length === 0 && ast.rest.length > 0) {
      const elemAst = ast.rest[0]!
      const elemBase = Array.isArray(baseValue) && baseValue.length > 0 ? baseValue[0] : undefined
      const out: Array<Candidate> = [{ value: [], shapes: ['emptyList'] }]
      if (SchemaAST.isArrays(elemAst)) {
        const innerBase = synthesizeBase(elemAst, depth + 1)
        out.push(
          { value: [[]], shapes: ['listOfLists'] },
          { value: [[], []], shapes: ['listOfLists'] },
          { value: [innerBase, []], shapes: ['listOfLists'] },
        )
      }
      for (const ec of generateInjections(elemAst, elemBase, depth + 1)) {
        out.push({ value: [ec.value], shapes: ['singletonList', ...ec.shapes] })
      }
      return out
    }
    const baseTuple =
      Array.isArray(baseValue) && baseValue.length >= ast.elements.length
        ? [...baseValue]
        : ast.elements.map(elem => synthesizeBase(elem, depth + 1))
    const out: Array<Candidate> = [{ value: [...baseTuple], shapes: [] }]
    for (let i = 0; i < ast.elements.length; i++) {
      for (const ec of generateInjections(ast.elements[i]!, baseTuple[i], depth + 1)) {
        const next = [...baseTuple]
        next[i] = ec.value
        out.push({ value: next, shapes: ec.shapes })
      }
    }
    if (ast.rest.length > 0) {
      const restBase =
        baseTuple.length > ast.elements.length ? baseTuple[ast.elements.length] : undefined
      for (const rc of generateInjections(ast.rest[0]!, restBase, depth + 1)) {
        out.push({
          value: [...baseTuple.slice(0, ast.elements.length), rc.value],
          shapes: rc.shapes,
        })
      }
    }
    return out
  }

  if (SchemaAST.isObjects(ast)) {
    const baseObj: Record<string, unknown> =
      baseValue !== null && typeof baseValue === 'object' && !Array.isArray(baseValue)
        ? { ...(baseValue as Record<string, unknown>) }
        : (synthesizeBase(ast, depth) as Record<string, unknown>)
    const out: Array<Candidate> = [{ value: { ...baseObj }, shapes: [] }]
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      if (SchemaAST.isOptional(prop.type)) {
        const omitted = { ...baseObj }
        delete omitted[prop.name]
        out.push({ value: omitted, shapes: ['omittedKey'] })
      }
      for (const fc of generateInjections(prop.type, baseObj[prop.name], depth + 1)) {
        out.push({ value: { ...baseObj, [prop.name]: fc.value }, shapes: fc.shapes })
      }
    }
    return out
  }

  return []
}

/**
 * Compile `Arbitrary.schema(schema)` and sample it deterministically,
 * returning any compile throw or `SampleError` in `error` instead of swallowing it.
 */
export const sampleArbitrary = <A>(
  schema: Schema.Top,
  options: Arbitrary.SampleOptions,
): { readonly values: ReadonlyArray<A>; readonly error: Option.Option<string> } => {
  let arb: Arbitrary.Arbitrary<unknown>
  try {
    arb = Arbitrary.schema(schema)
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    return { values: [], error: Option.some(`Arbitrary.schema failed: ${detail}`) }
  }
  const outcome = Effect.runSync(Effect.result(Arbitrary.sampleEffect(arb, options)))
  return Result.match(outcome, {
    onSuccess: drawn => ({ values: drawn as ReadonlyArray<A>, error: Option.none() }),
    onFailure: err => ({
      values: [],
      error: Option.some(
        `Arbitrary.sampleEffect exhausted after ${err.discards} discards (${err.generated} generated, seed ${String(err.seed)})`,
      ),
    }),
  })
}

/**
 * Generate deterministic values admitted by `schema`: valid `examples`
 * annotations (on the schema or its struct fields) are drawn first, followed by
 * seeded `Arbitrary.schema` draws and AST-directed adversarial injections
 * counted in `drawnShapes`. Any failure from `Arbitrary.schema` or
 * `Arbitrary.sampleEffect` is reported in `arbitraryError` rather than swallowed.
 */
export const valuesForSchema = <A, E>(
  schema: Schema.Codec<A, E>,
  options?: ValuesOptions,
): ValuesReport<A> => {
  const seed = options?.seed ?? DEFAULT_SEED
  const count = options?.count ?? DEFAULT_COUNT
  const size = options?.size ?? DEFAULT_SIZE
  const sampleOptions: Arbitrary.SampleOptions =
    options?.maxDiscards === undefined
      ? { seed, count, size }
      : { seed, count, size, maxDiscards: options.maxDiscards }

  const is = Schema.is(schema)
  const sampled = sampleArbitrary<A>(schema, sampleOptions)

  const values: Array<A> = []
  const seenValues = new Set<string>()
  const pushValid = (candidate: unknown): void => {
    if (!is(candidate)) return
    const key = valueKey(candidate)
    if (seenValues.has(key)) return
    seenValues.add(key)
    values.push(candidate)
  }

  for (const example of examplesOfAst(schema.ast)) pushValid(example)
  const sampleBase = sampled.values.find(is)
  for (const example of structFieldExamples(schema.ast, sampleBase)) pushValid(example)
  for (const val of sampled.values) pushValid(val)

  const baseValue: unknown = values.length > 0 ? values[0] : undefined
  const injected = generateInjections(schema.ast, baseValue, 0)
  const drawnShapes: Record<string, number> = {}
  const seenShapeKeys = new Set<string>()

  for (const candidate of injected) {
    if (!is(candidate.value)) continue
    const key = valueKey(candidate.value)
    for (const shape of candidate.shapes) {
      const shapeKey = `${shape}\u0000${key}`
      if (seenShapeKeys.has(shapeKey)) continue
      seenShapeKeys.add(shapeKey)
      drawnShapes[shape] = (drawnShapes[shape] ?? 0) + 1
    }
    if (!seenValues.has(key)) {
      seenValues.add(key)
      values.push(candidate.value)
    }
  }

  return {
    values,
    drawnShapes,
    arbitraryError: sampled.error,
  }
}
