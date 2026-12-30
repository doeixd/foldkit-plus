/** Sampling of argument Schemas for the generated law checks of `checkOperation`. */
import { Option, Schema, SchemaAST } from 'effect'
import { numericCheckBounds, sampleArbitrary } from './conformanceValues.js'
import * as Node from './node.js'
import { membersDroppingChecks } from './absenceShape.js'
import { readWhole } from './readBySchema.js'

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
  // A record (possibly with no prototype, which `String` cannot convert) is written as its fields.
  if (typeof value === 'object' && value !== null) {
    return `{ ${Object.entries(value)
      .map(([key, field]) => `${key}: ${formatVal(field)}`)
      .join(', ')} }`
  }
  return String(value)
}

interface ArgSamples {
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
  const members = membersDroppingChecks(schema.ast)
  const hasNumber = members.some(SchemaAST.isNumber)
  const hasString = members.some(SchemaAST.isString)
  const hasBoolean = members.some(SchemaAST.isBoolean)
  const pool: Array<unknown> = []
  if (hasNumber) {
    pool.push(...members.filter(SchemaAST.isNumber).flatMap(numericCheckBounds), ...AWKWARD_NUMBERS)
  }
  if (hasString) pool.push(...AWKWARD_STRINGS)
  if (hasBoolean) pool.push(...AWKWARD_BOOLEANS)
  if (pool.length === 0) pool.push(...AWKWARD_NUMBERS, ...AWKWARD_STRINGS, ...AWKWARD_BOOLEANS)

  const admitted: Array<unknown> = []
  const outside: Array<unknown> = []
  const seen = new Set<string>()
  const admitNull = nulls === 'own' || is(null)
  if (admitNull) {
    seen.add('object:null')
    admitted.push(null)
  }
  for (const val of pool) {
    const key = `${typeof val}:${formatVal(val)}`
    if (seen.has(key)) continue
    seen.add(key)
    if (is(val)) admitted.push(val)
    else outside.push(val)
  }

  // A claim compares term answers. Only the out-of-Schema probes need the raw inputs.
  const reads = (values: ReadonlyArray<unknown>) =>
    values.map(value => readWhole(schema.ast, value)).filter(value => !Node.isRefusal(value))
  const hand = reads(admitted)
  const sampled = sampleArbitrary<unknown>(schema, { count: 200, seed, size: 12 })
  const seeded = Option.isSome(sampled.error)
    ? hand
    : reads(sampled.values.filter(val => (admitNull && val === null) || is(val)))
  return { hand, seeded, outside, arbitraryError: sampled.error }
}
