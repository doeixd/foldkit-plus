/**
 * The places the lowered whole check (`loweredWritten.ts`) reads and names
 * in a state a lowered step left: the value a kept Schema owns at its place,
 * and what that place held before the step; a write's target as a stored
 * path, and whether one place is inside another. It imports nothing of
 * Effect.
 */
import type { Segment } from './loweredBase.js'
import { flat } from './loweredCopy.js'
import { listPlaces } from './loweredRules.js'
import { isTable } from './loweredTable.js'
import { tableRead, tableRow } from './loweredWrittenTable.js'
import {
  append,
  asText,
  concat,
  descriptorOf,
  every,
  filter,
  find,
  hasOwn,
  isArray,
  map,
  matches,
  ownKeys,
  ownNames,
  put as putAt,
  same,
} from './platform.js'
import { isObject, ours, priorAt } from './stateCopy.js'
import type { PortableCheck } from './valueCheck.js'

/**
 * A page's plain `Option` (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`)
 * as a discriminated result: `{ some: false }` for a none, `{ some: true, held }`
 * for a some, or undefined for any other value (including objects with extra
 * own enumerable keys). Read by own data properties, so no getter runs; a value
 * a check names an `Option` is read so only where the check declares one.
 */
export const plainOption = (
  value: unknown,
): { readonly some: false } | { readonly some: true; readonly held: unknown } | undefined => {
  if (typeof value !== 'object' || value === null || isArray(value) || isTable(value))
    return undefined
  if (!hasOwn(value, '_tag')) return undefined
  const tag: unknown = priorAt(value, '_tag')
  const keys = ownNames(value)
  // tag-check: open, a page's plain Option comes off the wire, its tag text compared with the two its encoding writes
  if (tag === 'None') return keys.length === 1 && keys[0] === '_tag' ? { some: false } : undefined
  // tag-check: open, the same wire text
  if (
    tag === 'Some' &&
    hasOwn(value, 'value') &&
    keys.length === 2 &&
    ((keys[0] === '_tag' && keys[1] === 'value') || (keys[0] === 'value' && keys[1] === '_tag'))
  ) {
    return { some: true, held: priorAt(value, 'value') }
  }
  return undefined
}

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
    const option = held === undefined ? undefined : plainOption(current)
    if (option !== undefined) {
      if (!option.some) return undefined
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
    current = isTable(current) ? tableRow(current, segment) : priorAt(current, segment)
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
 * `state` with `value` at `at`, from position `from`. Only a place no
 * earlier owner's copy holds is put, and only an earlier owner's check
 * declares an `Option`, so none is opened on the way.
 */
export const putOwned = (
  at: ReadonlyArray<string>,
  state: unknown,
  value: unknown,
  from = 0,
): unknown => {
  if (from >= at.length) return value
  const head = at[from]!
  const child = isTable(state) ? tableRow(state, head) : priorAt(state, head)
  return withOwn(state, head, putOwned(at, child, value, from + 1))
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
