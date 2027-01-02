/**
 * Whole-check and incremental-check walks for a lowered step (`loweredWritten.ts`),
 * reading `PortableCheck` without importing Effect.
 */
import type { Segment } from './loweredBase.js'
import { effectOption } from './loweredOption.js'
import { type OptionRead, plainOption } from './plainOption.js'
import { holds, isDataField, listPlaces, obeys } from './loweredRules.js'
import { isTable, readerOf } from './loweredTable.js'
import {
  freshRows,
  keyReader,
  keysDistinct,
  keysHeld,
  type ListCheck,
  listOf,
  tableRead,
} from './loweredWrittenTable.js'
import {
  every,
  facts,
  find,
  hasOwn,
  isArray,
  isOf,
  type Marks,
  marks,
  ownKeys,
  prepend,
  same,
  setItems,
  setProto,
  some,
} from './platform.js'
import { isObject, isPlainArray, isPlainRecord, isScalar, made, ours, oursAt } from './stateCopy.js'
import type { PortableCheck } from './valueCheck.js'

type Found = ReadonlyArray<Segment> | undefined

/**
 * An Option as a step's checks read it in the copy the step made: the plain
 * form, or an Effect Option a copy rebuilt (one MetaKit made, of the
 * prototypes a host that imports Effect handed it, so never a page's own).
 */
export const copiedOption = (value: unknown): OptionRead | undefined =>
  plainOption(value) ??
  (isObject(value) && ours.has(value) && !isPlainRecord(value) ? effectOption(value) : undefined)

export const field = (name: string): Segment => ({ _tag: 'Field', name })
export const index = (at: number): Segment => ({ _tag: 'Index', index: at })
const key = (row: unknown, keyField: string): Segment => ({
  _tag: 'Key',
  key:
    typeof row === 'object' && row !== null
      ? (row as Record<string, unknown>)[keyField]
      : undefined,
})

const below = (segment: Segment, found: Found): Found =>
  found === undefined ? undefined : prepend(segment, found)

/** The segment a list's item at `at` is found by: its position, or a keyed row's key. */
const itemSegment = (check: ListCheck, rows: ReadonlyArray<unknown>, at: number): Segment =>
  check.keyed === undefined ? index(at) : key(rows[at], check.keyed)

/** The place of the first issue Effect's parse finds in `value` under `check`; undefined where it finds none. */
const issueAt = (check: PortableCheck, value: unknown): Found => {
  switch (check._tag) {
    case 'Anything':
      return undefined
    case 'Literals':
      return some(check.values, each => each === value) ? undefined : []
    case 'Number':
      return typeof value === 'number' && every(check.rules, rule => obeys(rule, value))
        ? undefined
        : []
    case 'Text':
      return typeof value === 'string' && every(check.rules, rule => obeys(rule, value))
        ? undefined
        : []
    case 'Struct': {
      if (check.fields.length === 0) return value === null || value === undefined ? [] : undefined
      if (typeof value !== 'object' || value === null || isArray(value)) return []
      for (let at = 0; at < check.fields.length; at++) {
        const each = check.fields[at]!
        if (!holds(value, each.name)) {
          if (each.optional) continue
          return [field(each.name)]
        }
        const found = issueAt(each.check, (value as Record<string, unknown>)[each.name])
        if (found !== undefined) return below(field(each.name), found)
      }
      return undefined
    }
    case 'List': {
      const list = listOf(check, value)
      if (list === undefined) return []
      const { rows, table } = list
      const places = listPlaces(check.elements, check.rest, rows.length)
      for (let at = 0; at < places.end; at++) {
        const place = places.placeAt(at)
        if (at >= rows.length) {
          if (place.optional) continue
          return [index(at)]
        }
        const found = issueAt(place.check, rows[at])
        if (found !== undefined) return below(itemSegment(check, rows, at), found)
      }
      if (check.rest.length === 0 && rows.length > check.elements.length) return []
      // The oracle rebuilds a keyed list from its rows, refusing a key two hold or one no row may hold.
      if (
        check.keyed !== undefined &&
        table !== undefined &&
        !keysDistinct(check.keyed, check.selected === true, table)
      ) {
        return []
      }
      return every(check.rules, rule => obeys(rule, rows)) ? undefined : []
    }
    case 'Union':
      return some(check.members, member => issueAt(member, value) === undefined) ? undefined : []
    case 'Option': {
      const option = copiedOption(value)
      switch (option?.read) {
        case undefined:
        case 'accessor':
          return []
        case 'none':
          return undefined
        case 'some':
          return issueAt(check.value, option.held) === undefined ? undefined : []
      }
    }
    case 'Set': {
      // Effect parses a set's elements as a list under the synthetic key `values`, no stored step.
      if (!isOf(value, setProto)) return []
      const elements = setItems(value)
      for (let at = 0; at < elements.length; at++)
        if (issueAt(check.element, elements[at]) !== undefined) return []
      return undefined
    }
    case 'Tested':
      // A portable check holds no test (its `test` is `never`), so no value reaches here.
      return []
  }
}

/** The place of the first part of `value` not in decoded form under `check`, which its parse admits. */
export const formAt = (check: PortableCheck, value: unknown): Found => {
  switch (check._tag) {
    case 'Struct': {
      if (typeof value !== 'object' || value === null || !isPlainRecord(value)) return []
      for (let at = 0; at < check.fields.length; at++) {
        const each = check.fields[at]!
        if (!hasOwn(value, each.name)) continue
        if (!isDataField(value, each.name)) return [field(each.name)]
        const found = formAt(each.check, (value as Record<string, unknown>)[each.name])
        if (found !== undefined) return below(field(each.name), found)
      }
      const keys = ownKeys(value)
      for (let at = 0; at < keys.length; at++) {
        const own = keys[at]!
        if (isDataField(value, own)) continue
        return [
          typeof own === 'string' && some(check.fields, each => each.name === own)
            ? field(own)
            : { _tag: 'Key', key: own },
        ]
      }
      return undefined
    }
    case 'List': {
      const rows = listOf(check, value)?.rows ?? []
      if (check.keyed === undefined && !isPlainArray(value)) return []
      const places = listPlaces(check.elements, check.rest, rows.length)
      for (let at = 0; at < rows.length; at++) {
        const segment = itemSegment(check, rows, at)
        if (check.keyed === undefined && !isDataField(rows, `${at}`)) return [segment]
        const found = formAt(places.placeAt(at).check, rows[at])
        if (found !== undefined) return below(segment, found)
      }
      return undefined
    }
    case 'Union': {
      const member = find(check.members, each => issueAt(each, value) === undefined)
      return member === undefined ? [] : formAt(member, value)
    }
    case 'Option': {
      const option = copiedOption(value)
      return option?.read === 'some' ? formAt(check.value, option.held) : undefined
    }
    case 'Set': {
      // Its elements in insertion order, by position, as the oracle walks them.
      if (!isOf(value, setProto)) return []
      const elements = setItems(value)
      for (let at = 0; at < elements.length; at++) {
        const found = formAt(check.element, elements[at])
        if (found !== undefined) return below(index(at), found)
      }
      return undefined
    }
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
    case 'Tested':
      return undefined
  }
}

/** The stored place of the first failure of a copy's whole check under `check`; undefined where it passes. */
export const dataAt = (check: PortableCheck, value: unknown): Found => {
  // For a union, formAt already selects the first admitting member and refuses at the union if none admits.
  if (check._tag !== 'Union') {
    const issue = issueAt(check, value)
    if (issue !== undefined) return issue
  }
  return formAt(check, value)
}

const passedUnder = facts<PortableCheck, Marks>() // state: the values MetaKit made that passed a check, which a later step starts from; each dies with its value

const keysUntrusted = marks() // state: tables that passed whose index does not find each row by its key, never trusted by a later step; each dies with its table

const passedOf = (check: PortableCheck): Marks => {
  const known = passedUnder.get(check)
  if (known !== undefined) return known
  const made = marks()
  passedUnder.set(check, made)
  return made
}

/**
 * Whether the copy `value` passes `check`, `earlier` the value its place
 * held before the step: a value known to pass passes; a struct and a list
 * with no rules read their parts, a scalar part taken as before where
 * `earlier` (one MetaKit made, known to pass) holds it there; a keyed list
 * reads the rows it holds that `earlier` did not; every other check reads
 * the value whole. A value that passes and can never change is known to
 * pass from then on.
 */
export const passes = (check: PortableCheck, earlier: unknown, value: unknown): boolean => {
  if (!isObject(value)) return dataAt(check, value) === undefined
  const known = passedOf(check)
  if (known.has(value)) return true
  const was = (): object | undefined => trusted(check, known, earlier, value)
  let shown: boolean | undefined
  switch (check._tag) {
    case 'Struct':
      shown = structPasses(check, earlier, was, value)
      break
    case 'List':
      shown = listPasses(check, earlier, was, value)
      break
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
    case 'Union':
    case 'Option':
    case 'Set':
    case 'Tested':
      break
  }
  shown ??= dataAt(check, value) === undefined
  if (shown && made.has(value) && !keysUntrusted.has(value)) known.add(value)
  return shown
}

/** `earlier` where MetaKit made it and it passes `check`, shown now where it is not known; undefined otherwise. */
const trusted = (
  check: PortableCheck,
  known: Marks,
  earlier: unknown,
  value: object,
): object | undefined => {
  if (!isObject(earlier) || earlier === value || !made.has(earlier)) return undefined
  if (known.has(earlier)) return earlier
  // Known once it passes, unless what it holds cannot be trusted by a later step (a table's keys).
  passes(check, undefined, earlier)
  return known.has(earlier) ? earlier : undefined
}

type StructCheck = Extract<PortableCheck, { readonly _tag: 'Struct' }>

/** A struct's check from its fields', where it holds every field it declares; undefined otherwise. */
const structPasses = (
  check: StructCheck,
  earlier: unknown,
  was: () => object | undefined,
  value: object,
): boolean | undefined => {
  if (check.fields.length === 0 || !isPlainRecord(value)) return undefined
  const record = value as Record<string, unknown>
  const prior = was() as Record<string, unknown> | undefined
  for (let at = 0; at < check.fields.length; at++) {
    const each = check.fields[at]!
    if (!hasOwn(value, each.name)) return undefined
    const item = record[each.name]
    if (
      prior !== undefined &&
      isScalar(item) &&
      hasOwn(prior, each.name) &&
      same(prior[each.name], item)
    ) {
      continue
    }
    const before = prior === undefined ? oursAt(earlier, each.name) : prior[each.name]
    if (!passes(each.check, before, item)) return false
  }
  return true
}

/** A list's check from its places', where it has no rules and holds every place; a keyed list's from its new rows. */
const listPasses = (
  check: ListCheck,
  earlier: unknown,
  was: () => object | undefined,
  value: object,
): boolean | undefined => {
  if (check.rules.length > 0) return undefined
  if (check.keyed !== undefined) return rowsPass(check, was, value)
  if (!isPlainArray(value) || check.rest.length === 0) return undefined
  if (value.length < check.elements.length + check.rest.length - 1) return undefined
  const places = listPlaces(check.elements, check.rest, value.length)
  const known = was()
  // A place's check follows the length, so a scalar is taken as before only at one length.
  const prior = isPlainArray(known) && known.length === value.length ? known : undefined
  for (let at = 0; at < value.length; at++) {
    const item = value[at]
    if (prior !== undefined && isScalar(item) && same(prior[at], item)) continue
    const before = prior === undefined ? oursAt(known ?? earlier, `${at}`) : prior[at]
    if (!passes(places.placeAt(at).check, before, item)) return false
  }
  return true
}

/**
 * A keyed list's check from the rows it holds that the list before did not,
 * where this copy of the package vouches for both tables; else its whole
 * check.
 */
const rowsPass = (
  check: ListCheck,
  was: () => object | undefined,
  value: object,
): boolean | undefined => {
  const field = check.keyed
  const read = tableRead(value)
  const vouched = read?.vouched
  if (field === undefined || read === undefined || vouched === undefined) return undefined
  if (read.keyField !== field || check.elements.length > 0 || check.rest.length !== 1) {
    return undefined
  }
  const keyOf = keyReader(field, check.selected === true, vouched)
  if (keyOf === undefined) return undefined
  const prior = was()
  const fresh =
    prior === undefined || !isTable(prior) || readerOf(prior) === undefined
      ? undefined
      : freshRows(keyOf, vouched, prior)
  if (fresh !== undefined) return every(fresh, row => dataAt(check.rest[0]!, row) === undefined)
  const whole = dataAt(check, value) === undefined
  // A table whose index does not find each row by the key read from it is never trusted for its keys.
  if (whole && !keysHeld(keyOf, vouched)) keysUntrusted.add(value)
  return whole
}
