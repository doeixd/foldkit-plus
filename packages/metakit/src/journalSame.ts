/**
 * Whether one value is the other, to any reader (`sameLive`): what a journal
 * asks of a value it stored and read back. It keeps apart what the language's
 * equality and a stored form join: `-0` and `0`, a field left out and one
 * holding `undefined`, an `Option` and a record of its shape.
 */
import { Equal, Option } from 'effect'
import { isEffectDecimal, isEffectOption, isEffectRedacted } from './effectValue.js'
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
import { settled } from './stateCopyMarks.js'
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

/** What a decimal holds its number in: two of one number may hold it by another scale. */
const DECIMAL: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/** The first property of their own, but for `compared`, that is not alike. */
const properties = (
  a: object,
  b: object,
  depth: number,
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
    if (
      left === undefined ||
      right === undefined ||
      !hasOwn(left, 'value') ||
      !hasOwn(right, 'value') ||
      left.enumerable !== right.enumerable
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
  // What a built-in holds is in no property of its own: one it has was given to it, and is compared too.
  if (proto === setProto) {
    return lists(setItems(a), setItems(b), depth) ?? properties(a, b, depth)
  }
  if (proto === mapProto) return entries(a, b, depth) ?? properties(a, b, depth)
  if (isEffectOption(a) && isEffectOption(b)) {
    if (a._tag !== b._tag) return HERE
    const found =
      Option.isSome(a) && Option.isSome(b) ? differs(a.value, b.value, depth) : undefined
    return found ?? properties(a, b, depth)
  }
  const time = dateTime(a)
  if (time !== undefined) return same(time, dateTime(b)) ? properties(a, b, depth) : HERE
  if (isEffectDecimal(a)) {
    return isEffectDecimal(b) && Equal.equals(a, b) ? properties(a, b, depth, DECIMAL) : HERE
  }
  if (a instanceof URL) {
    return b instanceof URL && a.href === b.href ? properties(a, b, depth) : HERE
  }
  // What these hold is in no property a reader could be shown.
  if (isEffectRedacted(a) || ArrayBuffer.isView(a) || regExpText(a) !== undefined) return HERE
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
