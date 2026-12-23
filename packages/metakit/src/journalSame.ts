/**
 * Whether any two values a journal or a history holds are one to every reader;
 * a value of a kind it cannot look into is one with none, or named as unread
 * (`Reading`). A journal asks it of what it stored and read back, and
 * `History.verify` of what a step answered. It keeps apart what the language's
 * equality and a stored form join: `-0` and `0`, a field left out and one
 * holding `undefined`, an `Option` and a record of its shape.
 */
import { Equal, Option, Redacted, Schema } from 'effect'
import {
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectOption,
  isEffectRedacted,
} from './effectValue.js'
import { readerOf } from './loweredTable.js'
import { isHeldList } from './pathStore.js'
import {
  arrayProto,
  dateTime,
  descriptorOf,
  hasOwn,
  isArray,
  mapItems,
  mapProto,
  objectProto,
  ownKeys,
  protoOf,
  same,
  setItems,
  setProto,
} from './platform.js'
import { settled } from './stateCopyMarks.js'
import type { KeyedTable } from './keyedTable.js'

/** The deepest nesting compared; a cycle passes it. */
const MAX_DEPTH = 512

/** What is said of a value the comparison does not look into on its own account. */
export interface Reading {
  /** Two live secrets: apart whatever they hold, or compared by it. */
  readonly secrets: 'apart' | 'compared'
  /** A value of a kind that cannot be looked into: apart from any other, or passed over. */
  readonly unread: 'apart' | 'passed'
}
const STRICT: Reading = { secrets: 'apart', unread: 'apart' }

const unread = (reading: Reading): Place | undefined =>
  reading.unread === 'passed' ? undefined : HERE

type Place = ReadonlyArray<string>
const HERE: Place = []

const inside = (key: string, found: Place | undefined): Place | undefined =>
  found === undefined ? undefined : [key, ...found]

const lists = (
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
  depth: number,
  reading: Reading,
): Place | undefined => {
  if (a.length !== b.length) return HERE
  for (let i = 0; i < a.length; i++) {
    const found = inside(`${i}`, differs(a[i], b[i], depth, reading))
    if (found !== undefined) return found
  }
  return undefined
}

const entries = (a: object, b: object, depth: number, reading: Reading): Place | undefined => {
  const left = mapItems(a)
  const right = mapItems(b)
  if (left.length !== right.length) return HERE
  for (let i = 0; i < left.length; i++) {
    const found =
      differs(left[i]![0], right[i]![0], depth, reading) ??
      differs(left[i]![1], right[i]![1], depth, reading)
    if (found !== undefined) return inside(`${i}`, found)
  }
  return undefined
}

/** What a decimal holds its number in: two of one number may hold it by another scale. */
const DECIMAL: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/** The first property of their own, but for `compared`, that is not alike. */
const properties = (
  a: object,
  b: object,
  depth: number,
  reading: Reading,
  compared: ReadonlyArray<PropertyKey> = [],
): Place | undefined => {
  const rest = (value: object) => ownKeys(value).filter(key => !compared.includes(key))
  const keys = rest(a)
  const others = rest(b)
  if (others.length !== keys.length) {
    const only = others.find(key => !hasOwn(a, key)) ?? keys.find(key => !hasOwn(b, key))
    return only === undefined ? HERE : [String(only)]
  }
  for (const key of keys) {
    const left = descriptorOf(a, key)
    const right = descriptorOf(b, key)
    if (left === undefined || right === undefined || left.enumerable !== right.enumerable) {
      return [String(key)]
    }
    const found =
      hasOwn(left, 'value') && hasOwn(right, 'value')
        ? differs(left.value, right.value, depth, reading)
        : unread(reading)
    if (found !== undefined) return [String(key), ...found]
  }
  return undefined
}

const tables = (
  a: KeyedTable,
  b: KeyedTable,
  depth: number,
  reading: Reading,
): Place | undefined => {
  const left = readerOf(a)
  const right = readerOf(b)
  if (left === undefined || right === undefined) return HERE
  if (
    protoOf(a) !== protoOf(b) ||
    a.keyField !== b.keyField ||
    a.structured !== b.structured ||
    descriptorOf(a, 'whole')?.value !== descriptorOf(b, 'whole')?.value
  ) {
    return HERE
  }
  return lists(left.rows(a), right.rows(b), depth, reading)
}

const isTable = (value: object): value is KeyedTable =>
  readerOf(value) !== undefined || isHeldList(value)

const isPlain = (proto: unknown): boolean => proto === objectProto || proto === null

const objects = (a: object, b: object, depth: number, reading: Reading): Place | undefined => {
  if (isTable(a) && isTable(b)) return tables(a, b, depth, reading)
  const proto: unknown = protoOf(a)
  const other: unknown = protoOf(b)
  if (isPlain(proto) && isPlain(other)) return properties(a, b, depth, reading)
  if (proto !== other) return HERE
  if (proto === arrayProto)
    return isArray(a) && isArray(b) ? properties(a, b, depth, reading) : HERE
  // What a built-in holds is in no property of its own: one it has was given to it, and is compared too.
  if (proto === setProto) {
    return lists(setItems(a), setItems(b), depth, reading) ?? properties(a, b, depth, reading)
  }
  if (proto === mapProto) return entries(a, b, depth, reading) ?? properties(a, b, depth, reading)
  if (isEffectOption(a) && isEffectOption(b)) {
    if (a._tag !== b._tag) return HERE
    const found =
      Option.isSome(a) && Option.isSome(b) ? differs(a.value, b.value, depth, reading) : undefined
    return found ?? properties(a, b, depth, reading)
  }
  const time = dateTime(a)
  if (time !== undefined) return same(time, dateTime(b)) ? properties(a, b, depth, reading) : HERE
  if (isEffectDecimal(a)) {
    return isEffectDecimal(b) && Equal.equals(a, b)
      ? properties(a, b, depth, reading, DECIMAL)
      : HERE
  }
  if (a instanceof URL) {
    return b instanceof URL && a.href === b.href ? properties(a, b, depth, reading) : HERE
  }
  if (isEffectRedacted(a)) return redacted(a, b, depth, reading)
  // What any other holds may be in no property a reader could be shown.
  if (!shown(a, proto)) return unread(reading)
  return properties(a, b, depth, reading)
}

/** Whether all that `value` holds is in properties of its own: an instance of a `Schema.Class`, a duration or a time of Effect's. */
const shown = (value: object, proto: unknown): boolean =>
  Schema.isSchema(descriptorOf(proto as object, 'constructor')?.value) ||
  isEffectDuration(value) ||
  isEffectDateTime(value)

/** A secret's own value is compared as any other is, and never shown. */
const redacted = (a: object, b: object, depth: number, reading: Reading): Place | undefined => {
  if (reading.secrets === 'apart' || !isEffectRedacted(a) || !isEffectRedacted(b)) return HERE
  return differs(Redacted.value(a), Redacted.value(b), depth, reading) === undefined
    ? undefined
    : HERE
}

const differs = (a: unknown, b: unknown, depth: number, reading: Reading): Place | undefined => {
  if (same(a, b) && settled(a)) return undefined
  if (typeof a === 'function' && typeof b === 'function') return unread(reading)
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return HERE
  if (depth >= MAX_DEPTH) throw new Error('too deep to compare')
  return objects(a, b, depth + 1, reading)
}

/**
 * The first place at which `a` and `b` are not one value to every reader; none
 * where they are: the same kind of object with the same own properties, sets
 * and maps in the same order, a keyed list of the same kind and completeness
 * with the same rows, dates at the same time. `reading` says what holds for a
 * live secret, whose own difference is placed at the secret, and for a value
 * whose contents cannot be shown.
 */
export const liveDifference = (
  a: unknown,
  b: unknown,
  reading: Reading = STRICT,
): Option.Option<ReadonlyArray<string>> => {
  try {
    return Option.fromUndefinedOr(differs(a, b, 0, reading))
  } catch {
    // It nests too deep, or refused to be read: no more is known of it than of any other unread value.
    return Option.fromUndefinedOr(unread(reading))
  }
}

/** Whether `a` is `b` to every reader. */
export const sameLive = (a: unknown, b: unknown): boolean => Option.isNone(liveDifference(a, b))
