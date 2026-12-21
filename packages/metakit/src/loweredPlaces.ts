/**
 * The places the lowered whole check (`loweredWritten.ts`) reads and names
 * in a state a lowered step left: the value a kept Schema owns at its place,
 * and what that place held before the step; a write's target as a stored
 * path, and whether one place is inside another. It imports nothing of
 * Effect.
 */
import type { Segment } from './loweredBase.js'
import { flat } from './loweredCopy.js'
import { copiedOption } from './loweredWrittenCheck.js'
import { listPlaces } from './loweredRules.js'
import { buildTable, isTable } from './loweredTable.js'
import { tableRead, tableRow } from './loweredWrittenTable.js'
import {
  append,
  asText,
  concat,
  create,
  descriptorOf,
  every,
  filter,
  find,
  hasOwn,
  isArray,
  map,
  matches,
  ownKeys,
  protoOf,
  put as putAt,
  same,
} from './platform.js'
import { isObject, isPlainRecord, ours, priorAt } from './stateCopy.js'
import type { PortableCheck } from './valueCheck.js'

/** The Schemas a lowered step keeps: each a check and its place, the root's first. */
export type Owners = ReadonlyArray<readonly [PortableCheck, ReadonlyArray<string>]>

/** The checks `checks` (no union among them) make of `value`'s part at `segment`: a struct's field, a list's place, a keyed list's row. */
const checksAt = (
  checks: ReadonlyArray<PortableCheck>,
  segment: string,
  value: unknown,
): ReadonlyArray<PortableCheck> => {
  const out: Array<PortableCheck | undefined> = []
  for (let at = 0; at < checks.length; at++) {
    const check = checks[at]!
    switch (check._tag) {
      case 'Struct':
        append(out, find(check.fields, each => each.name === segment)?.check)
        break
      case 'List':
        if (check.keyed !== undefined) append(out, check.rest[0])
        else if (isArray(value)) {
          const places = listPlaces(check.elements, check.rest, value.length)
          if (+segment < places.end) append(out, places.placeAt(+segment).check)
        }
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
  }
  return flat(out)
}

/** One representation-aware step down from `state` at `segment`: keyed table row or own data property. */
const childAt = (state: unknown, segment: string): unknown =>
  isTable(state) ? tableRow(state, segment) : priorAt(state, segment)

/** Replaces the row at index `key` in a keyed table while keeping its keyed-table representation. */
const withTable = (state: unknown, key: string, value: unknown): unknown => {
  const table = tableRead(state)
  if (table === undefined || !matches(ARRAY_INDEX, key)) return state
  const rows = table.rows()
  const pos = +key
  if (pos >= rows.length) return state
  const prior = rows[pos]
  if (same(prior, value)) return state
  const nextRows: Array<unknown> = []
  for (let at = 0; at < rows.length; at++) append(nextRows, at === pos ? value : rows[at])
  const vouched = table.vouched
  if (vouched !== undefined) {
    if (
      vouched.table.structured === undefined &&
      typeof table.keyField === 'string' &&
      !same(priorAt(prior, table.keyField), priorAt(value, table.keyField))
    ) {
      const rebuilt = buildTable(table.keyField, nextRows)
      if (rebuilt !== 'none' && rebuilt !== undefined) return rebuilt
    }
    return vouched.reader.rebuild(vouched.table, nextRows)
  }
  if (typeof table.keyField === 'string') {
    const rebuilt = buildTable(table.keyField, nextRows)
    if (rebuilt !== 'none' && rebuilt !== undefined) return rebuilt
  }
  return state
}
/** The checks of the value an `Option` among `checks` holds; undefined where none of them is an `Option`. */
const optionHeld = (
  checks: ReadonlyArray<PortableCheck>,
): ReadonlyArray<PortableCheck> | undefined => {
  const held = filter(checks, isOption)
  return held.length === 0 ? undefined : flat(map(held, check => check.value))
}

const isOption = (
  check: PortableCheck,
): check is Extract<PortableCheck, { readonly _tag: 'Option' }> => check._tag === 'Option'

/**
 * The value the owner `owners[index]` checks under `state`, read as a lifted
 * child reads its state: through a plain `Option`'s value only where the
 * check of an earlier owner whose place holds this one declares an `Option`
 * there, so a value of a struct tagged `None` or `Some` is never taken for
 * one. Each part is read by its own data property. Undefined where no value
 * is there (absent, null or none), which owes nothing, or where a value on
 * the way is not one `trusted` admits. The root always holds `state`.
 */
export const ownedAt = (
  owners: Owners,
  index: number,
  state: unknown,
  trusted: (value: unknown) => boolean = () => true,
): { readonly value: unknown } | undefined => {
  const at = owners[index]![1]
  if (at.length === 0) return { value: state }
  let checks: ReadonlyArray<PortableCheck> = []
  let current = state
  for (let each = 0; each <= at.length; each++) {
    if (each === at.length ? isObject(current) && !trusted(current) : !trusted(current))
      return undefined
    const held = each === 0 ? undefined : optionHeld(checks)
    const option = held === undefined ? undefined : copiedOption(current)
    if (option !== undefined) {
      if (option.read !== 'some') return undefined
      current = option.held
      checks = held!
    }
    // An earlier owner placed here checks the value its place holds.
    for (let owner = 0; owner < index; owner++) {
      const place = owners[owner]![1]
      if (place.length === each && every(place, (name, k) => name === at[k]))
        checks = concat(checks, flat([owners[owner]![0]]))
    }
    if (each === at.length) break
    if (current === null || typeof current !== 'object') return undefined
    const segment = at[each]!
    checks = checksAt(checks, segment, current)
    current = childAt(current, segment)
  }
  return current === null || current === undefined ? undefined : { value: current }
}

/**
 * What the owner `owners[index]`'s place held before the step, read only
 * for a shortcut and only through values a copy made, so no trap of a state
 * the page built runs once the step's copies are made: undefined where
 * nothing is there, a value on the way is not one a copy made, or a read
 * throws.
 */
export const earlierAt = (owners: Owners, index: number, before: unknown): unknown => {
  try {
    return ownedAt(owners, index, before, value => isObject(value) && ours.has(value))?.value
  } catch {
    return undefined
  }
}

/**
 * `state` with `value` at `at`, from position `from`: unwraps any `Option`
 * ancestor declared by an earlier owner (or any `copiedOption` when called
 * without `owners`) and keeps it in the same `Option` form.
 */
export const putOwned = (
  at: ReadonlyArray<string>,
  state: unknown,
  value: unknown,
  from = 0,
  owners?: Owners,
  index = 0,
  checks: ReadonlyArray<PortableCheck> = [],
): unknown => {
  const maybeOpt =
    owners === undefined ? true : from === 0 ? false : optionHeld(checks) !== undefined
  const option = maybeOpt ? copiedOption(state) : undefined
  if (option !== undefined) {
    if (option.read !== 'some') return state
    const innerChecks = owners === undefined ? [] : optionHeld(checks)!
    const nextInner = putOwned(at, option.held, value, from, owners, index, innerChecks)
    if (same(nextInner, option.held)) return state
    if (isObject(state) && !isPlainRecord(state)) {
      const out: object = create(protoOf(state))
      putAt(out, 'value', nextInner)
      return out
    }
    return { _tag: 'Some', value: nextInner }
  }
  let nextChecks = checks
  if (owners !== undefined) {
    for (let owner = 0; owner < index; owner++) {
      const place = owners[owner]![1]
      if (place.length === from && every(place, (name, k) => name === at[k]))
        nextChecks = concat(nextChecks, flat([owners[owner]![0]]))
    }
  }
  if (from >= at.length) return value
  const head = at[from]!
  const childChecks = owners === undefined ? [] : checksAt(nextChecks, head, state)
  const nextChild = putOwned(at, childAt(state, head), value, from + 1, owners, index, childChecks)
  return isTable(state) ? withTable(state, head, nextChild) : withOwn(state, head, nextChild)
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/**
 * `state` with `value` at its own `key`, as a lowered step's write puts it
 * (`loweredStep.ts`'s `put` of one segment): `state` itself where it holds
 * that value there, or null onto a key it lacks; an array stays one.
 */
const withOwn = (state: unknown, key: string, value: unknown): unknown => {
  const base =
    state !== null && typeof state === 'object' ? (state as Record<string, unknown>) : undefined
  const owned = base !== undefined && hasOwn(base, key)
  if (!owned && value === null) return state
  if (owned && same(base[key], value)) return state
  if (isArray(state) && matches(ARRAY_INDEX, key) && +key <= state.length) {
    const next: Array<unknown> = []
    for (let at = 0; at < state.length; at++) append(next, state[at])
    putAt(next, +key, value)
    return next
  }
  // Its own enumerable properties copied, then `key` put: as an object spread gives them.
  const out: Record<string, unknown> = {}
  if (base !== undefined) {
    const keys = ownKeys(base)
    for (let at = 0; at < keys.length; at++) {
      const descriptor = descriptorOf(base, keys[at]!)
      if (descriptor?.enumerable === true) putAt(out, keys[at]!, base[keys[at] as string])
    }
  }
  putAt(out, key, value)
  return out
}

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
export const storedPlace = (
  state: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (let each = 0; each < target.length; each++) {
    const name = target[each]!
    const table = tableRead(current)
    if (table !== undefined) {
      const row = table.rows()[+name]
      append(at, { _tag: 'Key', key: priorAt(row, asText(table.keyField)) })
      current = row
    } else if (isArray(current)) {
      append(at, { _tag: 'Index', index: +name })
      current = priorAt(current, name)
    } else {
      append(at, { _tag: 'Field', name })
      current = priorAt(current, name)
    }
  }
  return at
}

const nameOf = (segment: Segment): string => {
  switch (segment._tag) {
    case 'Field':
      return asText(segment.name)
    case 'Index':
      return asText(segment.index)
    case 'Key':
      return asText(segment.key)
  }
}

/** Whether `path` begins with `prefix`, its segments compared by what they name. */
export const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length &&
  every(prefix, (segment, at) => nameOf(segment) === nameOf(path[at]!))
