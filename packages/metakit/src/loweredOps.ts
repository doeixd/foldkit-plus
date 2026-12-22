/**
 * Each core operator a lowering writes as a call, as a plain function giving
 * evaluation's answer for it, with the operator's own refusals thrown.
 */
import { ill, Refusal, unordered } from './loweredRefusal.js'
import { MAX, same } from './loweredBase.js'
import { equalityRefusal, nulRefusal, screened, screenEquality } from './loweredScreen.js'
import {
  apply,
  asText,
  codePointAt,
  concat as concatLists,
  every,
  filter,
  includes,
  indexWhere,
  isArray,
  isFiniteNumber,
  isInteger,
  isSafeInteger,
  put,
  same as objectIs,
  some,
} from './platform.js'
import { wellFormed } from './portable.js'

const strStartsWith = /* @__PURE__ */ (() => String.prototype.startsWith)() // at load
const strEndsWith = /* @__PURE__ */ (() => String.prototype.endsWith)() // at load
const strIncludes = /* @__PURE__ */ (() => String.prototype.includes)() // at load
const strReplace = /* @__PURE__ */ (() => String.prototype.replace)() // at load
const strToLower = /* @__PURE__ */ (() => String.prototype.toLowerCase)() // at load
const strToUpper = /* @__PURE__ */ (() => String.prototype.toUpperCase)() // at load

const kleene = (id: string, decided: boolean, args: ReadonlyArray<unknown>): boolean | null => {
  const other = indexWhere(args, arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])
  if (includes(args, decided)) return decided
  return includes(args, null) ? null : !decided
}

/** `bool.and`. */
export const and = (...args: ReadonlyArray<unknown>): boolean | null =>
  kleene('bool.and', false, args)
/** `bool.or`. */
export const or = (...args: ReadonlyArray<unknown>): boolean | null => kleene('bool.or', true, args)

/** `bool.not`. */
export const not = (value: unknown): boolean | null => {
  if (value === null) return null
  if (typeof value !== 'boolean') throw ill('bool.not', 'a boolean', value)
  return !value
}

/** `eq.is`: null equals null and nothing else. */
export const is = (left: unknown, right: unknown): boolean => {
  screenEquality('eq.is', [left, right])
  return same(left, right)
}

/** `eq.equals`, SQL's `=`. */
export const equals = (left: unknown, right: unknown): boolean | null => {
  if (left !== null) {
    const refused = equalityRefusal('eq.equals', left)
    if (refused !== undefined) throw refused
  }
  if (right !== null) {
    const refused = equalityRefusal('eq.equals', right)
    if (refused !== undefined) throw refused
  }
  if (left === null || right === null) return null
  return same(left, right)
}

/** `eq.in`. */
export const isIn = (needle: unknown, haystack: unknown): boolean => {
  screenEquality('eq.in', [needle])
  if (!isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)
  screenEquality('eq.in', [haystack])
  for (let i = 0; i < haystack.length; i++) {
    const item = haystack[i]
    if (same(needle, item === undefined ? null : item)) return true
  }
  return false
}

/** `eq.among`, SQL's `in`. */
export const among = (needle: unknown, candidates: unknown): boolean | null => {
  if (candidates === null) return null
  if (!isArray(candidates)) throw ill('eq.among', 'an array of candidates', candidates)
  if (candidates.length === 0) return false
  screenEquality('eq.among', [needle, candidates])
  if (needle === null) return null
  const present = filter(candidates, item => item !== null && item !== undefined)
  if (some(present, item => same(needle, item))) return true
  return present.length < candidates.length ? null : false
}

/** `null.isNull`. */
export const isNull = (value: unknown): boolean => value === null

/** NaN or an infinity, refused before null by the numeric operators. */
const finite = (id: string, values: ReadonlyArray<unknown>): void => {
  for (let i = 0; i < values.length; i++) {
    const value = screened(id, values[i])
    if (typeof value === 'number' && !isFiniteNumber(value))
      throw new Refusal('non-finite', id, `an operand is ${value}`)
  }
}

const arithmetic = (
  id: string,
  args: ReadonlyArray<unknown>,
  compute: (a: number, b: number) => number,
): number | null => {
  finite(id, args)
  if (includes(args, null)) return null
  const nums: Array<number> = []
  for (let i = 0; i < args.length; i++) {
    const n = args[i]
    if (typeof n !== 'number') throw ill(id, 'a number', n)
    put(nums, i, n)
  }
  for (let i = 0; i < nums.length; i++) {
    const n = nums[i]!
    if (n > MAX || n < -MAX)
      throw new Refusal('unsafe-integer', id, `the operand ${n} is past ±(2^53−1)`)
  }
  const a = nums[0]!
  const b = nums.length > 1 ? nums[1]! : 0
  const result = compute(a, b)
  if (isInteger(result) && !isSafeInteger(result)) {
    const shownArgs = nums.length > 1 ? `${a}, ${b}` : `${a}`
    throw new Refusal('unsafe-integer', id, `the result of ${shownArgs} is past ±(2^53−1)`)
  }
  return result === 0 ? 0 : result
}

/** `num.add`. */
export const add = (a: unknown, b: unknown): number | null =>
  arithmetic('num.add', [a, b], (x, y) => x + y)
/** `num.sub`. */
export const sub = (a: unknown, b: unknown): number | null =>
  arithmetic('num.sub', [a, b], (x, y) => x - y)
/** `num.mul`. */
export const mul = (a: unknown, b: unknown): number | null =>
  arithmetic('num.mul', [a, b], (x, y) => x * y)
/** `num.neg`. */
export const neg = (a: unknown): number | null => arithmetic('num.neg', [a], x => -x)

const comparison = (
  id: string,
  a: unknown,
  b: unknown,
  decide: (x: number, y: number) => boolean,
): boolean | null => {
  if (objectIs(screened(id, a), NaN) || objectIs(screened(id, b), NaN)) throw unordered(id)
  if (a === null || b === null) return null
  if (typeof a !== 'number') throw ill(id, 'a number', a)
  if (typeof b !== 'number') throw ill(id, 'a number', b)
  return decide(a, b)
}

/** `ord.lt`. */
export const lt = (a: unknown, b: unknown): boolean | null =>
  comparison('ord.lt', a, b, (x, y) => x < y)
/** `ord.lte`. */
export const lte = (a: unknown, b: unknown): boolean | null =>
  comparison('ord.lte', a, b, (x, y) => x <= y)
/** `ord.gt`. */
export const gt = (a: unknown, b: unknown): boolean | null =>
  comparison('ord.gt', a, b, (x, y) => x > y)
/** `ord.gte`. */
export const gte = (a: unknown, b: unknown): boolean | null =>
  comparison('ord.gte', a, b, (x, y) => x >= y)

/** A text operator over its operands: NUL refused before null, then each a string, made well formed. */
const textual = <A>(
  id: string,
  args: ReadonlyArray<unknown>,
  decide: (first: string, second: string) => A,
): A | null => {
  for (let i = 0; i < args.length; i++) {
    const value = args[i]
    const refused = value === null ? undefined : nulRefusal(id, value)
    if (refused !== undefined) throw refused
  }
  if (includes(args, null)) return null
  const texts: Array<string> = []
  for (let i = 0; i < args.length; i++) {
    const value = args[i]
    if (typeof value !== 'string') throw ill(id, 'a string', value)
    put(texts, i, wellFormed(value))
  }
  return decide(texts[0]!, texts.length > 1 ? texts[1]! : '')
}

/** -1, 0 or 1 as `a` is before, at or after `b` by code point. */
const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = codePointAt(a, i)
    const y = codePointAt(b, j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

/** `str.len`, in code points. */
export const len = (a: unknown): number | null =>
  textual('str.len', [a], text => {
    let count = 0
    for (let i = 0; i < text.length; count++) {
      i += codePointAt(text, i)! > 0xffff ? 2 : 1
    }
    return count
  })
/** `str.startsWith`. */
export const startsWith = (a: unknown, b: unknown): boolean | null =>
  textual('str.startsWith', [a, b], (text, part) => apply(strStartsWith, text, [part]) === true)
/** `str.endsWith`. */
export const endsWith = (a: unknown, b: unknown): boolean | null =>
  textual('str.endsWith', [a, b], (text, part) => apply(strEndsWith, text, [part]) === true)
/** `str.contains`. */
export const contains = (a: unknown, b: unknown): boolean | null =>
  textual('str.contains', [a, b], (text, part) => apply(strIncludes, text, [part]) === true)
/** `str.lowerAscii`. */
export const lowerAscii = (a: unknown): string | null =>
  textual('str.lowerAscii', [a], text =>
    asText(apply(strReplace, text, [/[A-Z]/g, (letter: string) => apply(strToLower, letter, [])])),
  )
/** `str.upperAscii`. */
export const upperAscii = (a: unknown): string | null =>
  textual('str.upperAscii', [a], text =>
    asText(apply(strReplace, text, [/[a-z]/g, (letter: string) => apply(strToUpper, letter, [])])),
  )
/** `str.concat`. */
export const concat = (a: unknown, b: unknown): string | null =>
  textual('str.concat', [a, b], (left, right) => left + right)
/** `str.trim`: space, tab, line feed and carriage return. */
export const trim = (a: unknown): string | null =>
  textual('str.trim', [a], text =>
    asText(apply(strReplace, text, [/^[ \t\n\r]+|[ \t\n\r]+$/g, ''])),
  )
/** `str.lt`, by code point. */
export const textLt = (a: unknown, b: unknown): boolean | null =>
  textual('str.lt', [a, b], (x, y) => byCodePoint(x, y) < 0)
/** `str.lte`. */
export const textLte = (a: unknown, b: unknown): boolean | null =>
  textual('str.lte', [a, b], (x, y) => byCodePoint(x, y) <= 0)
/** `str.gt`. */
export const textGt = (a: unknown, b: unknown): boolean | null =>
  textual('str.gt', [a, b], (x, y) => byCodePoint(x, y) > 0)
/** `str.gte`. */
export const textGte = (a: unknown, b: unknown): boolean | null =>
  textual('str.gte', [a, b], (x, y) => byCodePoint(x, y) >= 0)

type RecordFieldSpec = readonly [string, boolean, boolean?]

const isRecordFieldSpec = (each: unknown): each is RecordFieldSpec =>
  isArray(each) &&
  (each.length === 2 || (each.length === 3 && typeof each[2] === 'boolean')) &&
  typeof each[0] === 'string' &&
  typeof each[1] === 'boolean'

const isRecordFieldList = (value: unknown): value is ReadonlyArray<RecordFieldSpec> =>
  isArray(value) && every(value, isRecordFieldSpec)

/** The element `arr.append` adds: the value, or a record of `fields` to `values`. */
export const elementOf = (rest: ReadonlyArray<unknown>): unknown => {
  if (rest.length === 1) return rest[0]
  const fields = rest[0]
  const count = rest.length - 1
  if (!isRecordFieldList(fields) || fields.length !== count)
    throw ill('arr.append', 'a field per value', fields)
  const out: Record<string, unknown> = {}
  for (let index = 0; index < count; index++) {
    put(out, fields[index]![0], rest[index + 1] ?? null)
  }
  return out
}

/** `rec.make`: the record of `fields` to `values`. */
export const record = (fields: unknown, ...values: ReadonlyArray<unknown>): unknown => {
  if (!isRecordFieldList(fields) || fields.length !== values.length)
    throw ill('rec.make', 'a field per value', fields)
  const out: Record<string, unknown> = {}
  for (let index = 0; index < fields.length; index++) {
    const spec = fields[index]!
    // Taken as its field holds it: a held `undefined` is not a null, whose hold has run.
    const value = values[index]
    if (spec[2] === true && value === null) continue
    put(out, spec[0], value)
  }
  return out
}

/** `arr.append` on a list held as an array. */
export const append = (list: unknown, ...rest: ReadonlyArray<unknown>): unknown => {
  if (list === null) return null
  if (!isArray(list)) throw ill('arr.append', 'an array', list)
  return concatLists(list, [elementOf(rest)])
}
