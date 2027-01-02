/**
 * The data a journal's log is made of: frozen JSON, the same in memory as in
 * its text. One constructor makes it, for the encoder's output and for
 * restored text alike, so what is held is what its text gives back.
 *
 * It imports only the platform's functions, so a page that replays a journal
 * can load it.
 */
import { Result } from 'effect'
import {
  arrayProto,
  descriptorOf,
  freeze,
  hasOwn,
  isArray,
  isFiniteNumber,
  marks,
  objectProto,
  ownKeys,
  protoOf,
  put,
  same,
} from './platform.js'

/** JSON that nothing can change: dense arrays, plain records, text, booleans, null, and finite numbers other than `-0`. */
export type LogData =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<LogData>
  | { readonly [key: string]: LogData }

/** Where a value is no log data, and what it holds there. */
export interface NotLogData {
  readonly at: ReadonlyArray<string>
  readonly what: string
}

/** The deepest nesting a log holds; a cycle passes it too. */
const MAX_DEPTH = 512

const made = marks() // state: the arrays and records this module made and froze; each dies with its value

const refuse = (what: string): Result.Result<never, NotLogData> => Result.fail({ at: [], what })

const copyInto = (
  out: object,
  key: string,
  held: object,
  depth: number,
): NotLogData | undefined => {
  const descriptor = descriptorOf(held, key)
  if (descriptor === undefined) return { at: [key], what: 'a hole' }
  if (!hasOwn(descriptor, 'value')) return { at: [key], what: 'an accessor' }
  if (descriptor.enumerable !== true) return { at: [key], what: 'a hidden property' }
  const copied = copy(descriptor.value, depth)
  if (Result.isFailure(copied)) {
    return { at: [key, ...copied.failure.at], what: copied.failure.what }
  }
  put(out, key, copied.success)
  return undefined
}

const copyArray = (value: object, depth: number): Result.Result<LogData, NotLogData> => {
  if (protoOf(value) !== arrayProto) return refuse('an array of another kind')
  // cast: an array's `length` is its own data property, a number
  const length = descriptorOf(value, 'length')!.value as number
  if (ownKeys(value).length !== length + 1) return refuse('an array that is not dense')
  const out: Array<LogData> = []
  for (let i = 0; i < length; i++) {
    const failed = copyInto(out, `${i}`, value, depth + 1)
    if (failed !== undefined) return Result.fail(failed)
  }
  return Result.succeed(out)
}

const copyRecord = (value: object, depth: number): Result.Result<LogData, NotLogData> => {
  const proto: unknown = protoOf(value)
  if (proto !== objectProto && proto !== null) return refuse('a class instance')
  const out: { [key: string]: LogData } = {}
  for (const key of ownKeys(value)) {
    if (typeof key === 'symbol') return refuse('a symbol key')
    const failed = copyInto(out, key, value, depth + 1)
    if (failed !== undefined) return Result.fail(failed)
  }
  return Result.succeed(out)
}

const copy = (value: unknown, depth: number): Result.Result<LogData, NotLogData> => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return Result.succeed(value)
  }
  if (typeof value === 'number') {
    if (!isFiniteNumber(value)) return refuse(`the number ${value}`)
    return same(value, -0) ? refuse('the number -0') : Result.succeed(value)
  }
  if (typeof value !== 'object') return refuse(`a value of type ${typeof value}`)
  // cast: only this module marks a value, and what it marks is `LogData`
  if (made.has(value)) return Result.succeed(value as LogData)
  if (depth > MAX_DEPTH) return refuse(`more than ${MAX_DEPTH} levels of nesting`)
  const copied = isArray(value) ? copyArray(value, depth) : copyRecord(value, depth)
  if (Result.isSuccess(copied)) {
    // cast: both copiers give an object
    const out = freeze(copied.success as object)
    made.add(out)
  }
  return copied
}

/**
 * `value` as a journal's log holds it: a frozen copy read once, or where it is
 * something its JSON text would not give back. Data this module made is given
 * back as it is.
 */
export const logData = (value: unknown): Result.Result<LogData, NotLogData> => {
  try {
    return copy(value, 0)
  } catch {
    return refuse('a value that cannot be read')
  }
}
