/**
 * The operations on a list: its length (`arr.count`, `arr.isEmpty`), whether
 * it holds a scalar (`arr.has`), and what a write makes of it (`arr.append`,
 * `arr.move`, and `arr.include` and `arr.exclude` over a set held as a sorted
 * list of scalars). `arr.ts` builds the expressions that call them.
 */
import { coreOp, screensBoth, screensNone } from './coreOp.js'
import { Option } from 'effect'
import { readSelectorShape, sameSelector, selectorReader } from '../keyRow.js'
import {
  readFields,
  isList,
  isTable,
  isPart,
  PARTIAL_LIST,
  readerOf,
  listRows,
  termAppend,
  moveOrder,
  termRebuild,
} from '../loweredTable.js'
import * as Node from '../node.js'
import { scalarSet, compareCanonical } from '../nodeOrder.js'
import { readHeld, refusedForSet } from '../nodeText.js'
import { readable } from '../path.js'
import { editTable, isHeldList, rowsOf } from '../pathStore.js'
import { listOf } from '../platform.js'
import { NothingStood } from '../placeBefore.js'
import { applyHoldPlan } from '../writeHolds.js'
import { compileNodeElementHold } from '../writeHoldsJoin.js'
import { isOp } from './eq.js'
import { wellFormed } from './str.js'

/** The number of rows of a list, an array's or a held list's, or the refusal of any other value. */
const lengthOf = (id: Node.CoreOpId, items: unknown): number | Node.Refusal =>
  isList(items) ? items.length : Node.illTyped(id, 'an array', items)

/** An operator that asks its list for its length alone. */
type LengthOp<Id extends Node.CoreOpId> = Node.Op<Id> & {
  readonly evaluateRows: Node.Op<Id>['evaluate']
}

const count = ([items]: ReadonlyArray<unknown>) => lengthOf('arr.count', items)

export const countOp: LengthOp<'arr.count'> = /* @__PURE__ */ coreOp({
  id: 'arr.count',
  returns: 'number',
  nulls: 'strict',
  screens: screensNone,
  evaluate: count,
  evaluateRows: count,
  properties: {},
})

const isEmpty = ([items]: ReadonlyArray<unknown>) => {
  const length = lengthOf('arr.isEmpty', items)
  return Node.isRefusal(length) ? length : length === 0
}

export const isEmptyOp: LengthOp<'arr.isEmpty'> = /* @__PURE__ */ coreOp({
  id: 'arr.isEmpty',
  returns: 'boolean',
  nulls: 'strict',
  screens: screensNone,
  evaluate: isEmpty,
  evaluateRows: isEmpty,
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
  screens: screensBoth,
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
  if (!isList(list)) {
    return Node.illTyped('arr.append', 'an array', list)
  }
  if (isPart(list))
    return new Node.Refusal({ reason: 'unsupported', at: 'arr.append', detail: PARTIAL_LIST })
  let element = rest[0]
  if (rest.length !== 1) {
    const [given, ...values] = rest
    const read = readFields(given, 'arr.append', values.length)
    if (!read.ok) return new Node.Refusal(read.error)
    const { fields } = read
    const entries: Array<readonly [string, unknown]> = []
    for (let index = 0; index < fields.length; index++) {
      const field = fields[index]!.tuple
      const value = values[index] ?? null
      entries.push([field[0], field[1] ? Option.fromNullOr(value) : value])
    }
    element = Object.fromEntries(entries)
  }
  if (nodes !== undefined && nodes.length > 0) {
    const elementHold = compileNodeElementHold(nodes[0]!)
    if (Option.isSome(elementHold)) {
      const held = applyHoldPlan(
        element,
        elementHold.value.writeHolds.held,
        NothingStood,
        undefined,
        'term',
      )
      if (Node.isRefusal(held)) return held
      element = held
    }
  }
  if (!isTable(list)) return termAppend(list, element)
  const reader = readerOf(list)!
  return editTable(reader, () => termAppend(list, element))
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
  screens: screensNone,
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
    screens: screensBoth,
    evaluate: args => {
      const refused = refusedOf(args)
      if (refused !== undefined) return refused
      const [source, raw] = args
      const screened = refusedForSet(id, source) ?? refusedForSet(id, raw)
      if (screened !== undefined) return screened
      if (source === null) return null
      const list = listRows(source)
      if (list === undefined) return Node.illTyped(id, 'an array', source)
      if (raw === null) return source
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
              ? source
              : seen
            : [...seen.slice(0, at), value, ...seen.slice(at)]
        }
        return found ? seen : normalized ? source : seen
      }
      // Unsorted or duplicate input: canonicalize to ascending unique order so
      // include/exclude agree in either order on any array.
      if (id === 'arr.include' && !found) seen.push(value)
      return scalarSet(seen)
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
export const moveOp: Node.Op<'arr.move'> = /* @__PURE__ */ coreOp({
  id: 'arr.move',
  returns: 'operand',
  nulls: 'own',
  screens: screensBoth,
  evaluate: args => {
    const refused = refusedOf(args)
    if (refused !== undefined) return refused
    const [held, keyField, keyValue, toIndex] = args
    const selector = typeof keyField === 'string' ? keyField : readSelectorShape(keyField)
    if (keyField !== null && keyField !== undefined && selector === undefined) {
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
    if (!isList(held)) return Node.illTyped('arr.move', 'an array', held)
    if (isPart(held))
      return new Node.Refusal({ reason: 'unsupported', at: 'arr.move', detail: PARTIAL_LIST })
    if (selector === undefined) return Node.illTyped('arr.move', 'a string key field', keyField)
    if (keyValue === null) return held
    if (typeof toIndex !== 'number' || !Number.isInteger(toIndex)) {
      return Node.illTyped('arr.move', 'an integer index', toIndex)
    }
    // A held list found by this field moves the one row by its index.
    if (isHeldList(held) && sameSelector(held.structured?.shape ?? held.keyField, selector)) {
      const key = held.keyOf(keyValue)
      if (Option.isSome(key)) return held.move(key.value, toIndex)
    }
    const list = isTable(held) ? listRows(held)! : listOf(held)
    if (list.length === 0) return held
    const normKey =
      typeof keyValue === 'string'
        ? wellFormed(keyValue)
        : typeof keyValue === 'number' && Object.is(keyValue, -0)
          ? 0
          : keyValue
    const access = typeof selector === 'string' ? selector : selectorReader(selector, readHeld)
    const order = moveOrder<Node.Refusal>(list, toIndex, item => {
      if (typeof access !== 'string') {
        const cand = access(item)
        const badCand = refusedForSet('arr.move', cand)
        if (badCand !== undefined) return badCand
        const match = isOp.evaluate([cand, keyValue])
        return Node.isRefusal(match) ? match : match === true
      }
      // As a path reads it, so `patch` and `insert` match the same elements: an `Option` is its value or null.
      const field = access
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
      return normCand === normKey
    })
    if (order === undefined) return held
    if (Node.isRefusal(order)) return order
    const reordered = () => order.map(i => list[i])
    if (!isTable(held)) return reordered()
    const reader = readerOf(held)!
    if (reader.kind === 'entries') return reader.reorder(held, order)
    return editTable(reader, () => termRebuild(held, reordered()))
  },
  properties: {},
})
