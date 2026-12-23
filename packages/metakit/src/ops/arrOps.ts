/**
 * The operations on a list: its length (`arr.count`, `arr.isEmpty`), whether
 * it holds a scalar (`arr.has`), and what a write makes of it (`arr.append`,
 * `arr.move`, and `arr.include` and `arr.exclude` over a set held as a sorted
 * list of scalars). `arr.ts` builds the expressions that call them.
 */
import { coreOp } from './coreOp.js'
import { Option } from 'effect'
import type { SelectorShape } from '../keySelection.js'
import * as Node from '../node.js'
import { canonicalizeSet, compareCanonical } from '../nodeOrder.js'
import { readHeld, refusedForSet } from '../nodeText.js'
import { readable } from '../path.js'
import { isHeldList, rowsOf } from '../pathStore.js'
import { NothingStood } from '../placeBefore.js'
import { compileNodeElementHold } from '../writeHoldsJoin.js'
import { isOp } from './eq.js'
import { wellFormed } from './str.js'

/** The number of rows of a list, an array's or a held list's, or the refusal of any other value. */
const lengthOf = (id: Node.CoreOpId, items: unknown): number | Node.Refusal =>
  Array.isArray(items)
    ? items.length
    : isHeldList(items)
      ? items.size
      : Node.illTyped(id, 'an array', items)

export const countOp: Node.Op<'arr.count'> = /* @__PURE__ */ coreOp({
  id: 'arr.count',
  returns: 'number',
  nulls: 'strict',
  evaluate: ([items]) => lengthOf('arr.count', items),
  properties: {},
})

export const isEmptyOp: Node.Op<'arr.isEmpty'> = /* @__PURE__ */ coreOp({
  id: 'arr.isEmpty',
  returns: 'boolean',
  nulls: 'strict',
  evaluate: ([items]) => {
    const length = lengthOf('arr.isEmpty', items)
    return Node.isRefusal(length) ? length : length === 0
  },
  properties: {},
})

const normalizeHasScalar = (value: unknown): number | string | boolean | Node.Refusal => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    return Node.holdsNul([value]) ? Node.unportable('arr.has') : wellFormed(value)
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? Object.is(value, -0)
        ? 0
        : value
      : new Node.Refusal({ reason: 'non-finite', at: 'arr.has', detail: `operand is ${value}` })
  }
  return Node.illTyped('arr.has', 'a number, boolean or text', value)
}

export const hasOp: Node.Op<'arr.has'> = /* @__PURE__ */ coreOp({
  id: 'arr.has',
  returns: 'boolean',
  nulls: 'strict',
  refuses: value => refusedForSet('arr.has', value),
  evaluate: ([held, rawNeedle]) => {
    const rows = rowsOf(held)
    if (Option.isNone(rows)) return Node.illTyped('arr.has', 'an array', held)
    const needle = normalizeHasScalar(rawNeedle)
    if (Node.isRefusal(needle)) return needle
    let found = false
    for (const rawItem of rows.value) {
      const item = readHeld(rawItem)
      if (item === null) continue
      if (typeof item === 'string' && Node.holdsNul([item])) return Node.unportable('arr.has')
      if (typeof item === 'number' && !Number.isFinite(item)) {
        return new Node.Refusal({
          reason: 'non-finite',
          at: 'arr.has',
          detail: `list element is ${item}`,
        })
      }
      const norm = typeof item === 'string' ? wellFormed(item) : item
      if (norm === needle) found = true
    }
    return found
  },
  properties: {},
})

/** A refusal among `args`, which every list operation passes on first. */
const refusedOf = (args: ReadonlyArray<unknown>): Node.Refusal | undefined =>
  args.find(Node.isRefusal)

const evaluateAppend = (
  args: ReadonlyArray<unknown>,
  nodes?: ReadonlyArray<Node.Node>,
): unknown => {
  const refused = refusedOf(args)
  if (refused !== undefined) return refused
  const [list, ...rest] = args
  if (list === null) return null
  if (!Array.isArray(list) && !isHeldList(list)) {
    return Node.illTyped('arr.append', 'an array', list)
  }
  let element = rest[0]
  if (rest.length !== 1) {
    const [fields, ...values] = rest
    if (!Array.isArray(fields) || fields.length !== values.length) {
      return Node.illTyped('arr.append', 'a field per value', fields)
    }
    const entries: Array<readonly [string, unknown]> = []
    for (let index = 0; index < fields.length; index++) {
      const field: unknown = fields[index]
      if (
        !Array.isArray(field) ||
        field.length !== 2 ||
        typeof field[0] !== 'string' ||
        typeof field[1] !== 'boolean'
      ) {
        return Node.illTyped('arr.append', 'a [name, option] field descriptor', field)
      }
      const value = values[index] ?? null
      entries.push([field[0], field[1] ? Option.fromNullOr(value) : value])
    }
    element = Object.fromEntries(entries)
  }
  if (nodes !== undefined && nodes.length > 0) {
    const elementHold = compileNodeElementHold(nodes[0]!)
    if (Option.isSome(elementHold)) {
      const held = elementHold.value.writeHolds.hold(element, NothingStood)
      if (Node.isRefusal(held)) return held
      element = held
    }
  }
  // A held list refuses an element whose key a row holds (`duplicate-key`).
  return Array.isArray(list) ? [...list, element] : list.append(element)
}

/**
 * `arr.append(list, element)`: the list with the element at the end. Called
 * as `arr.append(list, fields, ...values)` the element is the record of
 * those fields to those values, each field a `[name, option]` pair: where
 * `option` is true the element's Schema holds it as an Effect `Option`, which
 * takes the value as some and null as none. Rebuilds nested held forms from the
 * list's element Schema through the single `HoldPlan`. A null list gives null;
 * a null element is appended as it is, since a list may hold null.
 */
export const appendOp: Node.Op<'arr.append'> & {
  readonly evaluateCall: (values: ReadonlyArray<unknown>, args: ReadonlyArray<Node.Node>) => unknown
} = /* @__PURE__ */ coreOp({
  id: 'arr.append',
  returns: 'operand',
  nulls: 'own',
  evaluate: args => evaluateAppend(args),
  evaluateCall: (args: ReadonlyArray<unknown>, nodes: ReadonlyArray<Node.Node>) =>
    evaluateAppend(args, nodes),
  properties: {},
})

/** A scalar a set may hold, or the refusal of anything else: a finite number or text without a NUL. */
export const setScalar = (id: Node.CoreOpId, value: unknown): number | string | Node.Refusal => {
  if (typeof value === 'string')
    return Node.holdsNul([value]) ? Node.unportable(id) : wellFormed(value)
  if (typeof value !== 'number') return Node.illTyped(id, 'a number or text', value)
  // -0 is held as 0, so includes of 0 and -0 agree in either order.
  return Number.isFinite(value)
    ? value + 0
    : new Node.Refusal({ reason: 'non-finite', at: id, detail: `${value} in a set` })
}

/** Ascending order of two scalars of one kind: numbers by value, text by code point. */
const compare = (
  id: Node.CoreOpId,
  a: number | string,
  b: number | string,
): number | Node.Refusal =>
  typeof a === typeof b
    ? compareCanonical(a, b)
    : Node.illTyped(id, `a ${typeof a} in a set of ${typeof a}s`, b)

/**
 * A set held as a list kept in ascending order, with `value` in or out. The
 * order is a function of the contents, which is what lets two includes swap.
 * A null list gives null; a null value changes nothing, since a set holds no
 * null; a list it leaves as it was is returned as it was given.
 */
const setOp = <Id extends 'arr.include' | 'arr.exclude'>(id: Id): Node.Op<Id> =>
  coreOp({
    id,
    returns: 'operand',
    nulls: 'own',
    evaluate: args => {
      const refused = refusedOf(args)
      if (refused !== undefined) return refused
      const [list, raw] = args
      const screened = refusedForSet(id, list) ?? refusedForSet(id, raw)
      if (screened !== undefined) return screened
      if (list === null) return null
      if (!Array.isArray(list)) return Node.illTyped(id, 'an array', list)
      if (raw === null) return list
      const value = setScalar(id, raw)
      if (Node.isRefusal(value)) return value
      let at = list.length
      let found = false
      let sorted = true
      let normalized = true
      let prev: string | number | undefined
      const seen: Array<string | number> = []
      for (let index = 0; index < list.length; index++) {
        const held = setScalar(id, list[index])
        if (Node.isRefusal(held)) return held
        if (!Object.is(held, list[index])) normalized = false
        const sign = compare(id, held, value)
        if (Node.isRefusal(sign)) return sign
        if (prev !== undefined) {
          const order = compare(id, prev, held)
          if (Node.isRefusal(order)) return order
          if (order >= 0) sorted = false
        }
        prev = held
        if (sign === 0) {
          found = true
          if (id === 'arr.exclude') continue
        } else if (sign > 0 && at === list.length) {
          at = index
        }
        seen.push(held)
      }
      if (sorted) {
        if (id === 'arr.include') {
          return found
            ? normalized
              ? list
              : seen
            : [...seen.slice(0, at), value, ...seen.slice(at)]
        }
        return found ? seen : normalized ? list : seen
      }
      // Unsorted or duplicate input: canonicalize to ascending unique order so
      // include/exclude agree in either order on any array.
      if (id === 'arr.include' && !found) seen.push(value)
      return canonicalizeSet(seen)
    },
    properties: {},
  })

// Pure: a page that names neither keeps neither, nor what orders a set.
export const includeOp: Node.Op<'arr.include'> = /* @__PURE__ */ setOp('arr.include')
export const excludeOp: Node.Op<'arr.exclude'> = /* @__PURE__ */ setOp('arr.exclude')

/**
 * `arr.move(list, keyField, keyValue, toIndex)`: move every element whose
 * `elem[keyField]` equals `keyValue` (an `Option` field reads as its value) as
 * one block, in their order, to `toIndex` of the list without them (clamped to
 * `[0, rest.length]`). Returns `list` unchanged (preserving identity) when no
 * element matches or the block is already there, so `move` is idempotent.
 */
const isShape = (v: unknown): v is SelectorShape =>
  typeof v === 'object' &&
  v !== null &&
  (('field' in v && typeof v.field === 'string') ||
    ('tuple' in v && Array.isArray(v.tuple) && v.tuple.every(f => typeof f === 'string')) ||
    ('struct' in v &&
      Array.isArray(v.struct) &&
      v.struct.every(
        p =>
          Array.isArray(p) &&
          p.length === 2 &&
          typeof p[0] === 'string' &&
          typeof p[1] === 'string',
      )))

const readShape = (shape: SelectorShape, item: object): unknown => {
  const get = (k: string) => (Object.hasOwn(item, k) ? readHeld(Reflect.get(item, k)) : null)
  if ('field' in shape) return get(shape.field)
  if ('tuple' in shape) return shape.tuple.map(get)
  return Object.fromEntries(shape.struct.map(([name, k]) => [name, get(k)]))
}

export const moveOp: Node.Op<'arr.move'> = /* @__PURE__ */ coreOp({
  id: 'arr.move',
  returns: 'operand',
  nulls: 'own',
  evaluate: args => {
    const refused = refusedOf(args)
    if (refused !== undefined) return refused
    const [held, keyField, keyValue, toIndex] = args
    const shape = isShape(keyField) ? keyField : undefined
    if (
      keyField !== null &&
      keyField !== undefined &&
      typeof keyField !== 'string' &&
      shape === undefined
    ) {
      return Node.illTyped('arr.move', 'a string key field', keyField)
    }
    if (keyValue !== null) {
      const badKey = refusedForSet('arr.move', keyValue)
      if (badKey !== undefined) return badKey
    }
    if (toIndex !== null && toIndex !== undefined) {
      if (typeof toIndex !== 'number') {
        return Node.illTyped('arr.move', 'an integer index', toIndex)
      }
      if (!Number.isFinite(toIndex)) {
        return new Node.Refusal({
          reason: 'non-finite',
          at: 'arr.move',
          detail: `index is ${toIndex}`,
        })
      }
      if (Number.isInteger(toIndex) && !Number.isSafeInteger(toIndex)) {
        return new Node.Refusal({
          reason: 'unsafe-integer',
          at: 'arr.move',
          detail: `index ${toIndex} is outside ±(2^53−1)`,
        })
      }
      if (!Number.isInteger(toIndex)) {
        return Node.illTyped('arr.move', 'an integer index', toIndex)
      }
    }
    if (held === null) return null
    if (!Array.isArray(held) && !isHeldList(held))
      return Node.illTyped('arr.move', 'an array', held)
    if (typeof keyField !== 'string' && shape === undefined)
      return Node.illTyped('arr.move', 'a string key field', keyField)
    if (keyValue === null) return held
    if (typeof toIndex !== 'number' || !Number.isInteger(toIndex)) {
      return Node.illTyped('arr.move', 'an integer index', toIndex)
    }
    // A held list found by this field moves the one row by its index.
    if (
      isHeldList(held) &&
      held.keyField === (shape === undefined ? keyField : JSON.stringify(shape))
    ) {
      const key = held.keyOf(keyValue)
      if (Option.isSome(key)) return held.move(key.value, toIndex)
    }
    const list = Array.isArray(held) ? held : held.toArray()
    if (list.length === 0) return held
    const normKey =
      typeof keyValue === 'string'
        ? wellFormed(keyValue)
        : typeof keyValue === 'number' && Object.is(keyValue, -0)
          ? 0
          : keyValue
    const matched: Array<unknown> = []
    const rest: Array<unknown> = []
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      if (item === null || typeof item !== 'object') {
        rest.push(item)
        continue
      }
      if (shape !== undefined) {
        const cand = readShape(shape, item)
        const badCand = refusedForSet('arr.move', cand)
        if (badCand !== undefined) return badCand
        const match = isOp.evaluate([cand, keyValue])
        if (Node.isRefusal(match)) return match
        ;(match === true ? matched : rest).push(item)
        continue
      }
      // As a path reads it, so `patch` and `insert` match the same elements: an `Option` is its value or null.
      // The scalar selector guard above establishes the field name here.
      const field = keyField as string
      const candidate = Object.hasOwn(item, field)
        ? readable((item as Record<string, unknown>)[field])
        : undefined
      if (typeof candidate === 'string' && Node.holdsNul([candidate])) {
        return Node.unportable('arr.move')
      }
      if (typeof candidate === 'number' && !Number.isFinite(candidate)) {
        return new Node.Refusal({
          reason: 'non-finite',
          at: 'arr.move',
          detail: `list element key is ${candidate}`,
        })
      }
      const normCand =
        typeof candidate === 'string'
          ? wellFormed(candidate)
          : typeof candidate === 'number' && Object.is(candidate, -0)
            ? 0
            : candidate
      if (normCand === normKey) {
        matched.push(item)
      } else {
        rest.push(item)
      }
    }
    if (matched.length === 0) return held
    const target = Math.max(0, Math.min(rest.length, toIndex))
    const next = [...rest.slice(0, target), ...matched, ...rest.slice(target)]
    if (next.length === list.length && next.every((item, i) => item === list[i])) {
      return held
    }
    return isHeldList(held) ? held.rebuild(next) : next
  },
  properties: {},
})
