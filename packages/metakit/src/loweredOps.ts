/**
 * Each core operator a lowering writes as a call, as a plain function giving
 * evaluation's answer for it, with the operator's own refusals thrown.
 */
import { ill, MAX, Refusal, same, unordered, unportable, wellFormed } from './loweredBase.js'
import { equalityRefusal, heldOf, nulRefusal, screenEquality } from './loweredScreen.js'
import { effectOption } from './loweredOption.js'

const kleene = (id: string, decided: boolean, args: ReadonlyArray<unknown>): boolean | null => {
  const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
  if (other >= 0) throw ill(id, 'a boolean', args[other])
  if (args.includes(decided)) return decided
  return args.includes(null) ? null : !decided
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
  for (const value of [left, right]) {
    const refused = value === null ? undefined : equalityRefusal('eq.equals', value)
    if (refused !== undefined) throw refused
  }
  if (left === null || right === null) return null
  return same(left, right)
}

/** `eq.in`. */
export const isIn = (needle: unknown, haystack: unknown): boolean => {
  screenEquality('eq.in', [needle])
  if (!Array.isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)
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
  if (!Array.isArray(candidates)) throw ill('eq.among', 'an array of candidates', candidates)
  if (candidates.length === 0) return false
  screenEquality('eq.among', [needle, candidates])
  if (needle === null) return null
  const present = candidates.filter(item => item !== null && item !== undefined)
  if (present.some(item => same(needle, item))) return true
  return present.length < candidates.length ? null : false
}

/** `null.isNull`. */
export const isNull = (value: unknown): boolean => value === null

/**
 * What a numeric operator's non-finite screen reads of an operand: what an
 * Effect `Some` holds, as evaluation's path read unwraps one, so both refuse
 * `Some(NaN)` for the same reason; the operand itself otherwise.
 */
const screened = (id: string, value: unknown): unknown => {
  const option = typeof value === 'object' && value !== null ? effectOption(value) : undefined
  return option === undefined ? value : heldOf(id, option)
}

/** NaN or an infinity, refused before null by the numeric operators. */
const finite = (id: string, values: ReadonlyArray<unknown>): void => {
  for (const operand of values) {
    const value = screened(id, operand)
    if (typeof value === 'number' && !Number.isFinite(value))
      throw new Refusal('non-finite', id, `an operand is ${value}`)
  }
}

const arithmetic = (
  id: string,
  args: ReadonlyArray<unknown>,
  compute: (a: number, b: number) => number,
): number | null => {
  finite(id, args)
  if (args.includes(null)) return null
  const other = args.find(arg => typeof arg !== 'number')
  if (other !== undefined) throw ill(id, 'a number', other)
  const unsafe = (args as ReadonlyArray<number>).find(arg => Math.abs(arg) > MAX)
  if (unsafe !== undefined)
    throw new Refusal('unsafe-integer', id, `the operand ${unsafe} is past ±(2^53−1)`)
  const result = compute(args[0] as number, args[1] as number)
  if (Number.isInteger(result) && !Number.isSafeInteger(result))
    throw new Refusal('unsafe-integer', id, `the result of ${args.join(', ')} is past ±(2^53−1)`)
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
  for (const value of [a, b]) if (Number.isNaN(screened(id, value))) throw unordered(id)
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
  decide: (texts: ReadonlyArray<string>) => A,
): A | null => {
  for (const value of args) {
    const refused = value === null ? undefined : nulRefusal(id, value)
    if (refused !== undefined) throw refused
  }
  if (args.includes(null)) return null
  const other = args.find(arg => typeof arg !== 'string')
  if (other !== undefined) throw ill(id, 'a string', other)
  return decide((args as ReadonlyArray<string>).map(wellFormed))
}

/** -1, 0 or 1 as `a` is before, at or after `b` by code point. */
const byCodePoint = (a: string, b: string): number => {
  const [left, right] = [Array.from(a), Array.from(b)]
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const [x, y] = [left[index]!.codePointAt(0)!, right[index]!.codePointAt(0)!]
    if (x !== y) return x < y ? -1 : 1
  }
  return Math.sign(left.length - right.length)
}

/** `str.len`, in code points. */
export const len = (a: unknown): number | null =>
  textual('str.len', [a], ([text]) => {
    let count = 0
    for (const _ of text!) count++
    return count
  })
/** `str.startsWith`. */
export const startsWith = (a: unknown, b: unknown): boolean | null =>
  textual('str.startsWith', [a, b], ([text, part]) => text!.startsWith(part!))
/** `str.endsWith`. */
export const endsWith = (a: unknown, b: unknown): boolean | null =>
  textual('str.endsWith', [a, b], ([text, part]) => text!.endsWith(part!))
/** `str.contains`. */
export const contains = (a: unknown, b: unknown): boolean | null =>
  textual('str.contains', [a, b], ([text, part]) => text!.includes(part!))
/** `str.lowerAscii`. */
export const lowerAscii = (a: unknown): string | null =>
  textual('str.lowerAscii', [a], ([text]) =>
    text!.replace(/[A-Z]/g, letter => letter.toLowerCase()),
  )
/** `str.upperAscii`. */
export const upperAscii = (a: unknown): string | null =>
  textual('str.upperAscii', [a], ([text]) =>
    text!.replace(/[a-z]/g, letter => letter.toUpperCase()),
  )
/** `str.concat`. */
export const concat = (a: unknown, b: unknown): string | null =>
  textual('str.concat', [a, b], ([left, right]) => left! + right!)
/** `str.trim`: space, tab, line feed and carriage return. */
export const trim = (a: unknown): string | null =>
  textual('str.trim', [a], ([text]) => text!.replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, ''))
/** `str.lt`, by code point. */
export const textLt = (a: unknown, b: unknown): boolean | null =>
  textual('str.lt', [a, b], ([x, y]) => byCodePoint(x!, y!) < 0)
/** `str.lte`. */
export const textLte = (a: unknown, b: unknown): boolean | null =>
  textual('str.lte', [a, b], ([x, y]) => byCodePoint(x!, y!) <= 0)
/** `str.gt`. */
export const textGt = (a: unknown, b: unknown): boolean | null =>
  textual('str.gt', [a, b], ([x, y]) => byCodePoint(x!, y!) > 0)
/** `str.gte`. */
export const textGte = (a: unknown, b: unknown): boolean | null =>
  textual('str.gte', [a, b], ([x, y]) => byCodePoint(x!, y!) >= 0)

/** The element `arr.append` adds: the value, or a record of `fields` to `values`. */
export const elementOf = (rest: ReadonlyArray<unknown>): unknown => {
  if (rest.length === 1) return rest[0]
  const [fields, ...values] = rest
  if (!Array.isArray(fields) || fields.length !== values.length)
    throw ill('arr.append', 'a field per value', fields)
  return Object.fromEntries(
    fields.map(([name]: readonly [string, boolean], index) => [name, values[index] ?? null]),
  )
}

/** `rec.make`: the record of `fields` to `values`. */
export const record = (fields: unknown, ...values: ReadonlyArray<unknown>): unknown => {
  const isFieldList =
    Array.isArray(fields) &&
    fields.every(
      each =>
        Array.isArray(each) &&
        each.length === 2 &&
        typeof each[0] === 'string' &&
        typeof each[1] === 'boolean',
    )
  if (!isFieldList || fields.length !== values.length)
    throw ill('rec.make', 'a field per value', fields)
  return Object.fromEntries(
    fields.map(([name]: readonly [string, boolean], index) => [name, values[index] ?? null]),
  )
}

/** `arr.append` on a list held as an array. */
export const append = (list: unknown, ...rest: ReadonlyArray<unknown>): unknown => {
  if (list === null) return null
  if (!Array.isArray(list)) throw ill('arr.append', 'an array', list)
  return [...list, elementOf(rest)]
}
