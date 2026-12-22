/**
 * Whether one value is the other, to any reader (`sameLive`): what a journal
 * asks of a value it stored and read back. It keeps apart what the language's
 * equality and a stored form join: `-0` and `0`, a field left out and one
 * holding `undefined`, an `Option` and a record of its shape.
 */
import { BigDecimal, Equal, Option, Redacted } from 'effect'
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
  regExpText,
  same,
  setItems,
  setProto,
} from './platform.js'
import { isObject, isPlainRecord, settled } from './stateCopyMarks.js'
import type { KeyedTable } from './keyedTable.js'

/** The deepest nesting compared; a cycle passes it. */
const MAX_DEPTH = 512

type Place = ReadonlyArray<string>
const HERE: Place = []

const inside = (key: string, found: Place | undefined): Place | undefined =>
  found === undefined ? undefined : [key, ...found]

const lists = (
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
  depth: number,
): Place | undefined => {
  if (a.length !== b.length) return HERE
  for (let i = 0; i < a.length; i++) {
    const found = inside(`${i}`, differs(a[i], b[i], depth))
    if (found !== undefined) return found
  }
  return undefined
}

const entries = (a: object, b: object, depth: number): Place | undefined => {
  const left = mapItems(a)
  const right = mapItems(b)
  if (left.length !== right.length) return HERE
  for (let i = 0; i < left.length; i++) {
    const found =
      differs(left[i]![0], right[i]![0], depth) ?? differs(left[i]![1], right[i]![1], depth)
    if (found !== undefined) return inside(`${i}`, found)
  }
  return undefined
}

const properties = (a: object, b: object, depth: number): Place | undefined => {
  const keys = ownKeys(a)
  if (ownKeys(b).length !== keys.length) {
    const only = ownKeys(b).find(key => !hasOwn(a, key)) ?? keys.find(key => !hasOwn(b, key))
    return only === undefined ? HERE : [String(only)]
  }
  for (const key of keys) {
    const left = descriptorOf(a, key)
    const right = descriptorOf(b, key)
    if (
      left === undefined ||
      right === undefined ||
      !hasOwn(left, 'value') ||
      !hasOwn(right, 'value')
    ) {
      return [String(key)]
    }
    const found = differs(left.value, right.value, depth)
    if (found !== undefined) return [String(key), ...found]
  }
  return undefined
}

const tables = (a: KeyedTable, b: KeyedTable, depth: number): Place | undefined => {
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
  return lists(left.rows(a), right.rows(b), depth)
}

const isTable = (value: object): value is KeyedTable =>
  readerOf(value) !== undefined || isHeldList(value)

const isPlain = (proto: unknown): boolean => proto === objectProto || proto === null

const objects = (a: object, b: object, depth: number): Place | undefined => {
  if (isTable(a) && isTable(b)) return tables(a, b, depth)
  const proto: unknown = protoOf(a)
  const other: unknown = protoOf(b)
  if (isPlain(proto) && isPlain(other)) return properties(a, b, depth)
  if (proto !== other) return HERE
  if (proto === arrayProto) return isArray(a) && isArray(b) ? properties(a, b, depth) : HERE
  if (proto === setProto) return lists(setItems(a), setItems(b), depth)
  if (proto === mapProto) return entries(a, b, depth)
  if (Option.isOption(a) && Option.isOption(b)) {
    if (Option.isNone(a) || Option.isNone(b)) return a._tag === b._tag ? undefined : HERE
    return differs(a.value, b.value, depth)
  }
  const time = dateTime(a)
  if (time !== undefined) return same(time, dateTime(b)) ? undefined : HERE
  if (BigDecimal.isBigDecimal(a)) return Equal.equals(a, b) ? undefined : HERE
  if (a instanceof URL) return b instanceof URL && a.href === b.href ? undefined : HERE
  // What these hold is in no property a reader could be shown.
  if (Redacted.isRedacted(a) || ArrayBuffer.isView(a) || regExpText(a) !== undefined) return HERE
  return properties(a, b, depth)
}

const differs = (a: unknown, b: unknown, depth: number): Place | undefined => {
  if (same(a, b) && settled(a)) return undefined
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return HERE
  if (depth >= MAX_DEPTH) return HERE
  return objects(a, b, depth + 1)
}

/**
 * The first place at which `a` and `b` are not one value to every reader; none
 * where they are: the same kind of object with the same own properties, sets
 * and maps in the same order, a keyed list of the same kind and completeness
 * with the same rows, dates at the same time. A live secret, or a value whose
 * contents cannot be shown, is never the same as another.
 */
export const liveDifference = (a: unknown, b: unknown): Option.Option<ReadonlyArray<string>> => {
  try {
    return Option.fromUndefinedOr(differs(a, b, 0))
  } catch {
    return Option.some(HERE)
  }
}

/** Whether `a` is `b` to every reader. */
export const sameLive = (a: unknown, b: unknown): boolean => Option.isNone(liveDifference(a, b))

/** Where two states that are not one differ: the fields that do, or the whole where neither is a record. */
export const partedPlaces = (a: unknown, b: unknown): ReadonlyArray<ReadonlyArray<string>> => {
  if (!isRecord(a) || !isRecord(b)) return [[]]
  const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
  const parted = names.filter(
    name => !hasOwn(a, name) || !hasOwn(b, name) || Option.isSome(liveDifference(a[name], b[name])),
  )
  return parted.length === 0 ? [[]] : parted.map(name => [name])
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isObject(value) && isPlainRecord(value)
