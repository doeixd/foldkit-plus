/** Sampling of argument Schemas for the generated law checks of `checkOperation`. */
import { Option, Schema, SchemaAST } from 'effect'
import { sampleArbitrary } from './conformanceValues.js'
import * as Node from './node.js'
import { present } from './ops/kind.js'

const AWKWARD_NUMBERS: ReadonlyArray<number> = [
  0,
  -0,
  1,
  -1,
  2,
  -2,
  Number.MAX_SAFE_INTEGER,
  -Number.MAX_SAFE_INTEGER,
  0.5,
  -0.5,
  1e200,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
]
const AWKWARD_STRINGS: ReadonlyArray<string> = ['', 'a', 'A', 'Ab', '🎉', '\ud800', '\0']
const AWKWARD_BOOLEANS: ReadonlyArray<boolean> = [true, false]

export const SAMPLE_REFUSAL = new Node.Refusal({
  reason: 'failed',
  at: 'sample',
  detail: 'probe refusal',
})

export const formatVal = (value: unknown): string => {
  if (Node.isRefusal(value)) return `Refusal(${value.reason})`
  if (Object.is(value, -0)) return '-0'
  if (typeof value === 'string') return JSON.stringify(value)
  return String(value)
}

const isIntSchema = (ast: SchemaAST.AST): boolean => {
  const checks =
    'checks' in ast
      ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
      : undefined
  if (checks === undefined) return false
  const hasInt = (list: ReadonlyArray<SchemaAST.Check<unknown>>): boolean =>
    list.some(c => {
      const id = (c.annotations?.representation as { readonly id?: string } | undefined)?.id
      return id === 'effect/schema/isInt' || (c._tag === 'FilterGroup' && hasInt(c.checks))
    })
  return hasInt(checks)
}

const rangeEndsOf = (schema: Schema.Top): ReadonlyArray<number> => {
  const ends: Array<number> = []
  for (const ast of present(schema.ast)) {
    const checks =
      'checks' in ast
        ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
        : undefined
    if (checks === undefined) continue
    const intOnly = isIntSchema(ast)
    const stepIn = (n: number, dir: 1 | -1): number =>
      intOnly ? n + dir : n + dir * Math.max(Number.MIN_VALUE, Math.abs(n) * Number.EPSILON * 2)
    const visit = (list: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
      for (const check of list) {
        if (check._tag === 'FilterGroup') {
          visit(check.checks)
          continue
        }
        const rep = check.annotations?.representation as
          | { readonly id?: string; readonly payload?: Record<string, unknown> }
          | undefined
        if (rep?.payload === undefined || rep.payload === null || typeof rep.payload !== 'object')
          continue
        const min = rep.payload['minimum']
        const exMin = rep.payload['exclusiveMinimum']
        const max = rep.payload['maximum']
        const exMax = rep.payload['exclusiveMaximum']
        if (typeof min === 'number') {
          ends.push(
            rep.id === 'effect/schema/isGreaterThan' || exMin === true ? stepIn(min, 1) : min,
          )
        }
        if (typeof exMin === 'number') ends.push(stepIn(exMin, 1))
        if (typeof max === 'number') {
          ends.push(
            rep.id === 'effect/schema/isLessThan' || exMax === true ? stepIn(max, -1) : max,
          )
        }
        if (typeof exMax === 'number') ends.push(stepIn(exMax, -1))
      }
    }
    visit(checks)
  }
  return ends
}

export interface ArgSamples {
  readonly hand: ReadonlyArray<unknown>
  readonly seeded: ReadonlyArray<unknown>
  readonly outside: ReadonlyArray<unknown>
  /** Set when `Arbitrary.schema` or `Arbitrary.sampleEffect` failed and `seeded` fell back to `hand`. */
  readonly arbitraryError: Option.Option<string>
}

export const sampleArg = (
  schema: Schema.Top,
  seed: number,
  nulls: 'strict' | 'own',
): ArgSamples => {
  const is = Schema.is(schema)
  const members = present(schema.ast)
  const hasNumber = members.some(SchemaAST.isNumber)
  const hasString = members.some(SchemaAST.isString)
  const hasBoolean = members.some(SchemaAST.isBoolean)
  const pool: Array<unknown> = []
  if (hasNumber) pool.push(...rangeEndsOf(schema), ...AWKWARD_NUMBERS)
  if (hasString) pool.push(...AWKWARD_STRINGS)
  if (hasBoolean) pool.push(...AWKWARD_BOOLEANS)
  if (pool.length === 0) pool.push(...AWKWARD_NUMBERS, ...AWKWARD_STRINGS, ...AWKWARD_BOOLEANS)

  const hand: Array<unknown> = []
  const outside: Array<unknown> = []
  const seen = new Set<string>()
  const admitNull = nulls === 'own' || is(null)
  if (admitNull) {
    seen.add('object:null')
    hand.push(null)
  }
  for (const val of pool) {
    const key = `${typeof val}:${formatVal(val)}`
    if (seen.has(key)) continue
    seen.add(key)
    if (is(val)) hand.push(val)
    else outside.push(val)
  }

  const sampled = sampleArbitrary<unknown>(schema, { count: 200, seed, size: 12 })
  const seeded = Option.isSome(sampled.error)
    ? hand
    : sampled.values.filter(val => (admitNull && val === null) || is(val))
  return { hand, seeded, outside, arbitraryError: sampled.error }
}
