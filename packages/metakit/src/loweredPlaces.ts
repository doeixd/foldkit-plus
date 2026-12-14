/**
 * The places the lowered whole check (`loweredWritten.ts`) reads and names
 * in a state a lowered step left: the value a kept Schema owns at its place,
 * and what that place held before the step; a write's target as a stored
 * path, and whether one place is inside another. It imports nothing of
 * Effect.
 */
import type { Segment } from './loweredBase.js'
import { isTable } from './loweredTable.js'
import { tableRead, tableRow } from './loweredWrittenTable.js'
import {
  append,
  asText,
  descriptorOf,
  every,
  hasOwn,
  isArray,
  matches,
  ownKeys,
  put as putAt,
  same,
} from './platform.js'
import { isObject, ours, priorAt } from './stateCopy.js'

/**
 * A page's plain `Option` (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`)
 * as what it holds: the value of a some, null for a none; undefined for any
 * other value.
 */
export const plainOption = (value: unknown): { readonly held: unknown } | undefined => {
  if (typeof value !== 'object' || value === null || isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const tag: unknown = record['_tag']
  // tag-check: open, a page's plain Option comes off the wire, its tag text compared with the two its encoding writes
  if (tag === 'None') return { held: null }
  // tag-check: open, the same wire text
  return tag === 'Some' && hasOwn(value, 'value') ? { held: record['value'] } : undefined
}

/**
 * The value held at `at` under `state`, read as a lifted child reads its
 * state, through a plain `Option`'s value; undefined where no value is there
 * (absent, null or none), which owes nothing, or where a value on the way is
 * not one `trusted` admits. The root always holds `state`.
 */
export const ownedAt = (
  at: ReadonlyArray<string>,
  state: unknown,
  trusted: (value: unknown) => boolean = () => true,
): { readonly value: unknown } | undefined => {
  if (at.length === 0) return { value: state }
  let current = state
  for (let each = 0; each < at.length; each++) {
    if (!trusted(current)) return undefined
    const segment = at[each]!
    const option = plainOption(current)
    if (option !== undefined) current = option.held
    if (current === null || typeof current !== 'object') return undefined
    current = isTable(current)
      ? tableRow(current, segment)
      : (current as Record<string, unknown>)[segment]
  }
  if (isObject(current) && !trusted(current)) return undefined
  const option = plainOption(current)
  if (option !== undefined) current = option.held
  return current === null || current === undefined ? undefined : { value: current }
}

/**
 * What `at` held before the step, read only for a shortcut and only through
 * values a copy made, so no trap of a state the page built runs once the
 * step's copies are made: undefined where nothing is there, a value on the
 * way is not one a copy made, or a read throws.
 */
export const earlierAt = (at: ReadonlyArray<string>, before: unknown): unknown => {
  try {
    return ownedAt(at, before, value => isObject(value) && ours.has(value))?.value
  } catch {
    return undefined
  }
}

/** `state` with `value` at the place `ownedAt` reads at `at`, from position `from`: through a plain `Option` on the way, kept one. */
export const putOwned = (
  at: ReadonlyArray<string>,
  state: unknown,
  value: unknown,
  from = 0,
): unknown => {
  const option = plainOption(state)
  if (option !== undefined) {
    return option.held === null
      ? state
      : { _tag: 'Some', value: putOwned(at, option.held, value, from) }
  }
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
