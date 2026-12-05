/**
 * What a lowered step calls on a page (`@doeixd/metakit/lowered`): each
 * operator a lowering knows as a plain function, the reads and writes of a
 * state held as plain objects and arrays, and the table a keyed list's rows
 * are found in. It imports nothing, of Effect or of MetaKit, so a page that
 * runs a step `Compile` wrote holds these functions and nothing else; a
 * bundler keeps the ones the step names.
 *
 * Every function gives evaluation's answer for the operator it is named
 * after: a value, null, or a thrown `Refusal` with evaluation's reason, place
 * and words. `test/lower.test.ts` holds the two to one answer.
 */

/** Evaluation declined to answer: thrown by an operator and caught by the step, which says why it could not run. */
export class Refusal {
  constructor(
    readonly reason: string,
    readonly at: string,
    readonly detail: string,
    /** Where a row machine's own step refused (`Machine.each`): the step answers with this. */
    readonly cause?: Why,
  ) {}
}

/** A write the state cannot take, thrown by `put` and caught by the step. */
export class Blocked {
  constructor(
    readonly target: ReadonlyArray<string>,
    readonly detail: string,
  ) {}
}

/** The reason a lowered step could not run, as `Transition.step`'s `Refused` gives it, in plain data. */
export type Why =
  | { readonly _tag: 'Input' }
  | { readonly _tag: 'Supplied' }
  | { readonly _tag: 'UnknownMessage'; readonly tag: string }
  | { readonly _tag: 'Guard'; readonly answer: false | null }
  | { readonly _tag: 'GuardRefused'; readonly refusal: Refusal }
  | { readonly _tag: 'Evaluation'; readonly refusal: Refusal }
  | {
      readonly _tag: 'Unwritable'
      readonly target: ReadonlyArray<string>
      readonly detail: string
    }

/**
 * What a lowered step gives: the next state, the records it emitted and the
 * targets of the writes that changed the state, in order; or why it could not
 * run. A step that changes nothing gives the state it was given.
 */
export type Outcome<State, Emit> =
  | {
      readonly ok: true
      readonly state: State
      readonly emitted: ReadonlyArray<Emit>
      readonly writes: ReadonlyArray<ReadonlyArray<string>>
    }
  | { readonly ok: false; readonly why: Why }

/** A field a row machine's step left out, which a patch then deletes. */
export const ABSENT: unique symbol = Symbol('absent')

const MAX = Number.MAX_SAFE_INTEGER
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

const kind = (value: unknown): string => (Array.isArray(value) ? 'an array' : typeof value)

/** The refusal of an operand that is not of the operator's type. */
export const ill = (at: string, expected: string, value: unknown): Refusal =>
  new Refusal('ill-typed', at, `expected ${expected}, got ${kind(value)}`)

const unportable = (at: string): Refusal =>
  new Refusal('unportable', at, 'text holding a NUL character, which Postgres cannot store')

const unordered = (at: string): Refusal =>
  new Refusal('non-finite', at, 'NaN has no order and no equal')

const isPlain = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** `text` as a database holds it: each lone surrogate as U+FFFD. */
const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, '�')

/** The value as JSON, or as text, for a refusal's words. */
const shown = (value: unknown): string => {
  try {
    const json = JSON.stringify(value)
    if (json !== undefined) return json
  } catch {
    // A bigint or a cycle has no JSON.
  }
  return String(value) || '<unprintable value>'
}

/** A path's segments as a refusal names them. */
const format = (segments: ReadonlyArray<string>): string =>
  segments.length === 0
    ? '$'
    : segments
        .map(segment => (segment === '$' ? '\\$' : segment.replace(/[\\.]/g, '\\$&')))
        .join('.')

/** Whether `value` holds text with a NUL, at any depth of arrays and plain records. */
export const holdsNul = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (typeof value === 'string') return value.includes('\u0000')
  if (value === null || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(item => holdsNul(item, seen))
  if (!isPlain(value)) return false
  return Object.keys(value).some(key => holdsNul((value as Record<string, unknown>)[key], seen))
}

/** The refusal equality gives `value`: text holding a NUL or NaN, at any depth. */
const equalityRefusal = (
  at: string,
  value: unknown,
  seen: Set<object> = new Set(),
): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const refused = equalityRefusal(at, item, seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value)) return undefined
  for (const key of Object.keys(value)) {
    const refused = equalityRefusal(at, (value as Record<string, unknown>)[key], seen)
    if (refused !== undefined) return refused
  }
  return undefined
}

const screenEquality = (at: string, values: ReadonlyArray<unknown>): void => {
  for (const value of values) {
    const refused = equalityRefusal(at, value)
    if (refused !== undefined) throw refused
  }
}

/** Two values as equality compares them: text by character, zero by value, records and arrays by their parts. */
const same = (left: unknown, right: unknown): boolean => {
  if (typeof left === 'string' && typeof right === 'string')
    return left === right || wellFormed(left) === wellFormed(right)
  if (Object.is(left, right) || (left === 0 && right === 0)) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return false
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => same(item, right[index]))
  }
  if (Array.isArray(right) || !isPlain(left) || !isPlain(right)) return false
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every(
    key =>
      Object.hasOwn(right, key) &&
      same((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
  )
}

// Reading ---------------------------------------------------------------

/** The value of `from` at `key`, or null where it holds none: one segment of a read. */
export const at = (from: unknown, key: string): unknown =>
  from !== null && typeof from === 'object' && Object.hasOwn(from, key)
    ? (from as Record<string, unknown>)[key]
    : null

/** A read's value as evaluation gives it: absent is null, and -0 is 0. */
export const read = (value: unknown): unknown =>
  value === undefined ? null : value === 0 ? 0 : value

// Choosing --------------------------------------------------------------

/** A condition's branch: true or false, null for null, and the refusal of anything else. */
export const branch = (cond: unknown): boolean | null => {
  if (cond === true || cond === false || cond === null) return cond
  throw ill('if', 'a boolean', cond)
}

/** A `Match`'s subject as its cases name values: text made well formed; refused where it holds a NUL. */
export const subject = (target: unknown): unknown => {
  if (holdsNul(target)) throw unportable('match')
  return typeof target === 'string' ? wellFormed(target) : target
}

/** What a `Match` with no fallback gives a subject no case names: null for null, refused otherwise. */
export const unmatched = (target: unknown): null => {
  if (target === null) return null
  throw new Refusal('unmatched', 'match', `no case names ${shown(target)}`)
}

// Operators -------------------------------------------------------------

const kleene = (id: string, decided: boolean, args: ReadonlyArray<unknown>): boolean | null => {
  if (args.includes(decided)) return decided
  const other = args.find(arg => arg !== null && typeof arg !== 'boolean')
  if (other !== undefined) throw ill(id, 'a boolean', other)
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
  if (!Array.isArray(haystack)) throw ill('eq.in', 'an array of candidates', haystack)
  screenEquality('eq.in', [needle, haystack])
  return haystack.some(item => same(needle, item === undefined ? null : item))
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

/** NaN or an infinity, refused before null by the numeric operators. */
const finite = (id: string, values: ReadonlyArray<unknown>): void => {
  for (const value of values)
    if (typeof value === 'number' && !Number.isFinite(value))
      throw new Refusal('non-finite', id, `an operand is ${value}`)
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
  for (const value of [a, b]) if (Number.isNaN(value)) throw unordered(id)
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
  for (const value of args) if (value !== null && holdsNul(value)) throw unportable(id)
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
const elementOf = (rest: ReadonlyArray<unknown>): unknown => {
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

// Folds -----------------------------------------------------------------

/** The rows of a fold's source: null gives null, and anything but a list is refused. */
export const rows = (id: string, source: unknown): ReadonlyArray<unknown> | null => {
  if (source === null || source === undefined) return null
  if (!Array.isArray(source)) throw ill(`rows.${id}`, 'a list', source)
  return source
}

const passes = (where: (row: unknown) => unknown, row: unknown): boolean => where(row) === true

/** Whether a thrown value is a refusal a quantifier may pass over. */
const refusalOf = (error: unknown): Refusal => {
  if (error instanceof Refusal) return error
  throw error
}

const quantify = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  decisive: boolean,
): boolean | null => {
  if (elements === null) return null
  let refused: Refusal | undefined
  for (const row of elements) {
    try {
      if (passes(where, row) === decisive) return decisive
    } catch (error) {
      refused ??= refusalOf(error)
    }
  }
  if (refused !== undefined) throw refused
  return !decisive
}

/** `any`: true once a row passes, whatever another refused. */
export const any = (elements: ReadonlyArray<unknown> | null, where: (row: unknown) => unknown) =>
  quantify(elements, where, true)
/** `every`: false once a row fails, whatever another refused. */
export const every = (elements: ReadonlyArray<unknown> | null, where: (row: unknown) => unknown) =>
  quantify(elements, where, false)

/** `count`: how many rows pass; refused at the first refused test. */
export const count = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
): number | null => {
  if (elements === null) return null
  let total = 0
  for (const row of elements) if (passes(where, row)) total++
  return total
}

/** `find`: the first row that passes, or its value; null where none does. */
export const find = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  value?: (row: unknown) => unknown,
): unknown => {
  if (elements === null) return null
  for (const row of elements)
    if (passes(where, row)) {
      const found = value === undefined ? row : value(row)
      return found === undefined ? null : found
    }
  return null
}

/** `keep`: the rows that pass, or the list given where every row does. */
export const keep = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  const kept = elements.filter(row => passes(where, row))
  return kept.length === elements.length ? elements : kept
}

/**
 * `row` with each of `fields` set to `values`, as a patch writes it: null onto
 * an absent field leaves it absent, `ABSENT` deletes the field, and a row no
 * value changes is returned as it was.
 */
const writeFields = (
  row: Readonly<Record<string, unknown>>,
  fields: ReadonlyArray<string>,
  values: ReadonlyArray<unknown>,
): Readonly<Record<string, unknown>> => {
  let next: Record<string, unknown> | undefined
  fields.forEach((field, index) => {
    const value = values[index] === undefined ? null : values[index]
    const owned = Object.hasOwn(row, field)
    if (!owned && (value === null || value === ABSENT)) return
    if (value === ABSENT) {
      next ??= { ...row }
      delete next[field]
      return
    }
    if (Object.is(owned ? row[field] : undefined, value)) return
    next ??= { ...row }
    next[field] = value
  })
  return next ?? row
}

const patchRow = (
  id: string,
  row: unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
): unknown => {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) throw ill(id, 'a record', row)
  return writeFields(row as Readonly<Record<string, unknown>>, fields, set(row))
}

/** `patch`: each row that passes with `fields` set to what `set` gives for it; the list given where none changes. */
export const patch = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  let changed = false
  const out = elements.map(row => {
    if (!passes(where, row)) return row
    const next = patchRow('rows.patch', row, fields, set)
    changed ||= next !== row
    return next
  })
  return changed ? out : elements
}

// Keyed lists -----------------------------------------------------------

/** A key as a keyed list compares it, or the refusal of one no row may hold; null for null. */
const keyFrom = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return null
  const refused = equalityRefusal('keyed', raw)
  if (refused !== undefined) return refused
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return ill('keyed', 'a scalar key', raw)
}

const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    row !== null && typeof row === 'object' && Object.hasOwn(row, field)
      ? (row as Record<string, unknown>)[field]
      : undefined,
  )

/** `value` as a key a row may hold, or undefined for null, NaN, text holding a NUL or anything but a scalar. */
export const keyOf = (value: unknown): unknown => {
  const key = keyFrom(value)
  return key === null || key instanceof Refusal ? undefined : key
}

const duplicate = (field: string, key: unknown): Refusal =>
  new Refusal(
    'duplicate-key',
    'keyed',
    `two rows would hold the key ${typeof key === 'string' ? JSON.stringify(key) : String(key)} on field "${field}"`,
  )

/**
 * Where each key sits in a list, kept beside the list for as long as it
 * lives. A list that appends to or patches another shares its map: a key's
 * place is read back from the row there, so a map shared by two lists that
 * went different ways is noticed, and the list's own map is made again.
 */
const indexes = new WeakMap<ReadonlyArray<unknown>, Map<unknown, number>>() // state: each list's index, made once; a list never changes

const indexOf = (
  list: ReadonlyArray<unknown>,
  field: string,
  fresh = false,
): Map<unknown, number> => {
  let index = fresh ? undefined : indexes.get(list)
  if (index === undefined) {
    index = new Map()
    list.forEach((row, place) => index!.set(rowKey(row, field), place))
    indexes.set(list, index)
  }
  return index
}

/** The place of the row whose key is `key`, or -1. */
const placeOf = (list: ReadonlyArray<unknown>, field: string, key: unknown): number => {
  const place = indexOf(list, field).get(key)
  if (place === undefined) return -1
  if (place < list.length && Object.is(rowKey(list[place], field), key)) return place
  const own = indexOf(list, field, true).get(key)
  return own === undefined ? -1 : own
}

/** The rows of a keyed list a fold's pinned test can pass: the one whose key is `key`, or none. */
export const pinned = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  return place === -1 ? [] : [list[place]]
}

/** The keyed `list` with its row at `key` replaced by `row`; refused where `row` takes another row's key. */
export const replace = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
  row: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  if (place === -1 || Object.is(list[place], row)) return list
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const next = rowKey(row, field)
  if (next instanceof Refusal) throw next
  const out = list.slice()
  out[place] = row
  if (Object.is(next, key)) {
    indexes.set(out, indexOf(list, field))
    return out
  }
  if (placeOf(list, field, next) !== -1) throw duplicate(field, next)
  return out
}

/** The keyed `list` without the row at `key`. */
export const remove = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  return place === -1 ? list : [...list.slice(0, place), ...list.slice(place + 1)]
}

/** `arr.append` on a keyed list: refused where a row holds the new row's key. */
export const appendKeyed = (
  list: unknown,
  field: string,
  ...rest: ReadonlyArray<unknown>
): unknown => {
  if (list === null) return null
  if (!Array.isArray(list)) throw ill('arr.append', 'an array', list)
  const row = elementOf(rest)
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const key = rowKey(row, field)
  if (key instanceof Refusal) throw key
  const index = indexOf(list, field)
  if (placeOf(list, field, key) !== -1) throw duplicate(field, key)
  const out = [...list, row]
  index.set(key, list.length)
  indexes.set(out, index)
  return out
}

/** `rows` held as a keyed list: refused where one is no record, holds no key a row may hold, or takes another's. */
export const rebuild = (rows: unknown, field: string): unknown => {
  if (!Array.isArray(rows)) return rows
  const index = new Map<unknown, number>()
  rows.forEach((row, place) => {
    const key =
      row === null || typeof row !== 'object' ? ill('keyed', 'a record', row) : rowKey(row, field)
    if (key instanceof Refusal) throw key
    if (index.has(key)) throw duplicate(field, key)
    index.set(key, place)
  })
  indexes.set(rows, index)
  return rows
}

// Writing ---------------------------------------------------------------

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const store = (
  current: unknown,
  target: ReadonlyArray<string>,
  index: number,
  value: unknown,
): unknown => {
  const key = target[index]!
  const base =
    current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
  const child =
    index === target.length - 1
      ? value
      : store(Object.hasOwn(base, key) ? base[key] : undefined, target, index + 1, value)
  if (Array.isArray(current) && ARRAY_INDEX.test(key) && Number(key) <= current.length) {
    const next = [...current]
    next[Number(key)] = child
    return next
  }
  return { ...base, [key]: child }
}

/**
 * `state` with `value` at `target`, copied along the spine, or `state`
 * itself where it holds that value there already; null written onto an
 * absent key leaves it absent. Throws `Blocked` for a write under a parent
 * that holds no value.
 */
export const put = <State>(state: State, target: ReadonlyArray<string>, value: unknown): State => {
  let current: unknown = state
  for (let index = 0; index < target.length - 1; index++) {
    const key = target[index]!
    current =
      current !== null && typeof current === 'object' && Object.hasOwn(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined
    if (current === null || current === undefined)
      throw new Blocked(
        target,
        `is under "${format(target.slice(0, index + 1))}", which holds no value: write the whole value`,
      )
  }
  const last = target[target.length - 1]!
  const owned = current !== null && typeof current === 'object' && Object.hasOwn(current, last)
  if (!owned && value === null) return state
  if (owned && Object.is((current as Record<string, unknown>)[last], value)) return state
  // cast: a write copies `state`'s own shape with one value replaced
  return store(state, target, 0, value) as State
}

/** The tag the union at `at` holds in `state`, or undefined where the union holds no value. */
const heldTag = (
  state: unknown,
  at: ReadonlyArray<string>,
  tag: string,
): { tag: unknown } | undefined => {
  let current = state
  for (const key of at) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key))
      return undefined
    current = (current as Record<string, unknown>)[key]
  }
  if (current === null || current === undefined) return undefined
  return {
    tag:
      typeof current === 'object' && Object.hasOwn(current, tag)
        ? (current as Record<string, unknown>)[tag]
        : undefined,
  }
}

/** Refuses writing `value` to the tag at `at` where the state holds another variant there. */
export const keepsTag = (
  before: unknown,
  target: ReadonlyArray<string>,
  value: unknown,
  at: ReadonlyArray<string>,
  tag: string,
): void => {
  const held = heldTag(before, at, tag)
  if (held !== undefined && !Object.is(held.tag, value))
    throw new Blocked(
      target,
      `changes the variant of "${format(at)}" from ${shown(held.tag)} to ${shown(value)}: write the whole value`,
    )
}

/** Refuses a write to a field only the `allowed` variants of the union at `at` declare, where it holds another. */
export const variant = (
  before: unknown,
  target: ReadonlyArray<string>,
  at: ReadonlyArray<string>,
  tag: string,
  allowed: ReadonlyArray<unknown>,
): void => {
  const held = heldTag(before, at, tag)
  if (held === undefined || allowed.some(each => Object.is(each, held.tag))) return
  const owners =
    allowed.length === 0
      ? 'a field of no variant'
      : `a field of the variant${allowed.length > 1 ? 's' : ''} ${allowed.map(each => JSON.stringify(each)).join(', ')} only`
  throw new Blocked(
    target,
    `is ${owners}, and "${format(at)}" holds the variant ${JSON.stringify(held.tag)}: write the whole value`,
  )
}

// The step --------------------------------------------------------------

/** What a guard that is not true gives: `Guard` for false or null, and the refusal of anything else. */
export const unguarded = (answer: unknown): Outcome<never, never> =>
  answer === false || answer === null
    ? { ok: false, why: { _tag: 'Guard', answer } }
    : {
        ok: false,
        why: { _tag: 'GuardRefused', refusal: ill('transition guard', 'a boolean', answer) },
      }

/** What a guard that threw gives. */
export const guardRefused = (error: unknown): Outcome<never, never> => ({
  ok: false,
  why: { _tag: 'GuardRefused', refusal: refusalOf(error) },
})

/** What a write, an emitted value or a row machine's step that threw gives. */
export const refused = (error: unknown): Outcome<never, never> => {
  if (error instanceof Blocked)
    return { ok: false, why: { _tag: 'Unwritable', target: error.target, detail: error.detail } }
  const refusal = refusalOf(error)
  return {
    ok: false,
    why: refusal.cause === undefined ? { _tag: 'Evaluation', refusal } : refusal.cause,
  }
}

/** A row machine's step on its row, refused with the child's reason where it could not run. */
export const stepped = (outcome: Outcome<unknown, unknown>): Readonly<Record<string, unknown>> => {
  if (!outcome.ok) throw new Refusal('failed', 'Machine.each', outcome.why._tag, outcome.why)
  // cast: a row machine's state is a row, a record
  return outcome.state as Readonly<Record<string, unknown>>
}

/** Throws the refusal of a write whose place the state cannot hold, known when the step was written. */
export const blocked = (target: ReadonlyArray<string>, detail: string): never => {
  throw new Blocked(target, detail)
}

/** The key a fold's pinned test names, or undefined where its value is refused or no key a row may hold. */
export const pin = (value: () => unknown): unknown => {
  try {
    return keyOf(value())
  } catch (error) {
    refusalOf(error)
    return undefined
  }
}

/** What an expression that threw gives. */
export const answerRefused = (error: unknown): Answer<never> => ({
  ok: false,
  refusal: refusalOf(error),
})

/** What a lowered expression gives: its value, or the refusal evaluation gives. */
export type Answer<A> =
  | { readonly ok: true; readonly value: A | null }
  | { readonly ok: false; readonly refusal: Refusal }

/** A field of a row machine's stepped row, or `ABSENT` where its step left the field out. */
export const field = (row: Readonly<Record<string, unknown>>, name: string): unknown =>
  Object.hasOwn(row, name) ? row[name] : ABSENT

/** What a machine's step gives a message whose tag names no transition. */
export const unknownMessage = (tag: string): Outcome<never, never> => ({
  ok: false,
  why: { _tag: 'UnknownMessage', tag },
})
