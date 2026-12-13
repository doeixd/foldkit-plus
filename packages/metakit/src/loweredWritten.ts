/**
 * The whole check a lowered step runs after its writes, on a value as a page holds
 * it: plain objects and arrays, keyed lists as keyed tables, a declared set as
 * a `Set`, an `Option` as its plain tagged shape. It reads the `PortableCheck` a transition recorded
 * of a Schema, which answers as `Schema.is` of it, and gives the stored place
 * of the first failure as the step's oracle (`wholeCheck.ts`) does:
 * - the parse's first issue, in Effect's order (fields in declaration order,
 *   a list's places in order, then what the list owes as a whole), at the
 *   node that owes it; a union that admits it under no member, an `Option`'s
 *   value, a set's element and a filter all at their own place, a keyed row
 *   by its key;
 * - then the value's decoded form under the member each union accepted:
 *   plain objects whose present fields are own enumerable data properties,
 *   dense plain arrays, a set's elements by position in insertion order.
 * `Compile` declines a Schema whose check has no plain form, so every check
 * here is one the oracle makes. It imports nothing of Effect.
 */
import { holds, listPlaces, obeys } from './loweredRules.js'
import { isPlain, type Origin, type Segment, type Why } from './loweredBase.js'
import { isTable } from './loweredTable.js'
import type { PortableCheck } from './valueCheck.js'

type Found = ReadonlyArray<Segment> | undefined

const field = (name: string): Segment => ({ _tag: 'Field', name })
const index = (at: number): Segment => ({ _tag: 'Index', index: at })
const key = (row: unknown, keyField: string): Segment => ({
  _tag: 'Key',
  key:
    typeof row === 'object' && row !== null
      ? (row as Record<string, unknown>)[keyField]
      : undefined,
})

const below = (segment: Segment, found: Found): Found =>
  found === undefined ? undefined : [segment, ...found]

/**
 * A page's plain `Option` (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`)
 * as what it holds: the value of a some, null for a none; undefined for any
 * other value.
 */
const plainOption = (value: unknown): { readonly held: unknown } | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  // tag-check: open — a page's plain Option comes off the wire, its tag text compared with the two its encoding writes
  const tag: unknown = Reflect.get(value, '_tag')
  if (tag === 'None') return { held: null }
  return tag === 'Some' && 'value' in value ? { held: Reflect.get(value, 'value') } : undefined
}

type ListCheck = Extract<PortableCheck, { readonly _tag: 'List' }>

/** The rows of a keyed list's value, where it is the table its check keys by that field. */
const rowsOf = (check: ListCheck, value: unknown): ReadonlyArray<unknown> | undefined => {
  if (check.keyed === undefined) return Array.isArray(value) ? value : undefined
  return isTable(value) && value.keyField === check.keyed ? value.toArray() : undefined
}

/** The segment a list's item at `at` is found by: its position, or a keyed row's key. */
const itemSegment = (check: ListCheck, rows: ReadonlyArray<unknown>, at: number): Segment =>
  check.keyed === undefined ? index(at) : key(rows[at], check.keyed)

/** The place of the first issue Effect's parse finds in `value` under `check`; undefined where it finds none. */
const issueAt = (check: PortableCheck, value: unknown): Found => {
  switch (check._tag) {
    case 'Anything':
      return undefined
    case 'Literals':
      return check.values.some(each => each === value) ? undefined : []
    case 'Number':
      return typeof value === 'number' && check.rules.every(rule => obeys(rule, value))
        ? undefined
        : []
    case 'Text':
      return typeof value === 'string' && check.rules.every(rule => obeys(rule, value))
        ? undefined
        : []
    case 'Struct': {
      if (check.fields.length === 0) return value === null || value === undefined ? [] : undefined
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
      for (const each of check.fields) {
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
      const rows = rowsOf(check, value)
      if (rows === undefined) return []
      const places = listPlaces(check.elements, check.rest, rows.length)
      for (let at = 0; at < places.end; at++) {
        const place = places.at(at)
        if (at >= rows.length) {
          if (place.optional) continue
          return [index(at)]
        }
        const found = issueAt(place.check, rows[at])
        if (found !== undefined) return below(itemSegment(check, rows, at), found)
      }
      if (check.rest.length === 0 && rows.length > check.elements.length) return []
      return check.rules.every(rule => obeys(rule, rows)) ? undefined : []
    }
    case 'Union':
      return check.members.some(member => issueAt(member, value) === undefined) ? undefined : []
    case 'Option': {
      const option = plainOption(value)
      if (option === undefined) return []
      return option.held === null || issueAt(check.value, option.held) === undefined
        ? undefined
        : []
    }
    case 'Set': {
      // Effect parses a set's elements as a list under the synthetic key `values`, no stored step.
      if (!(value instanceof Set)) return []
      for (const element of value) if (issueAt(check.element, element) !== undefined) return []
      return undefined
    }
    case 'Tested':
      // A portable check holds no test (its `test` is `never`), so no value reaches here.
      return []
  }
}

/** The place of the first part of `value` not in decoded form under `check`, which its parse admits. */
const formAt = (check: PortableCheck, value: unknown): Found => {
  switch (check._tag) {
    case 'Struct': {
      if (typeof value !== 'object' || value === null || !isPlain(value)) return []
      for (const each of check.fields) {
        if (!Object.hasOwn(value, each.name)) continue
        if (!isDataField(value, each.name)) return [field(each.name)]
        const found = formAt(each.check, (value as Record<string, unknown>)[each.name])
        if (found !== undefined) return below(field(each.name), found)
      }
      for (const own of Reflect.ownKeys(value)) {
        if (isDataField(value, own)) continue
        return [
          typeof own === 'string' && check.fields.some(each => each.name === own)
            ? field(own)
            : { _tag: 'Key', key: own },
        ]
      }
      return undefined
    }
    case 'List': {
      const rows = rowsOf(check, value) ?? []
      if (check.keyed === undefined && Object.getPrototypeOf(value) !== Array.prototype) return []
      const places = listPlaces(check.elements, check.rest, rows.length)
      for (let at = 0; at < rows.length; at++) {
        const segment = itemSegment(check, rows, at)
        if (check.keyed === undefined && !isDataField(rows, String(at))) return [segment]
        const found = formAt(places.at(at).check, rows[at])
        if (found !== undefined) return below(segment, found)
      }
      return undefined
    }
    case 'Union': {
      const member = check.members.find(each => issueAt(each, value) === undefined)
      return member === undefined ? [] : formAt(member, value)
    }
    case 'Option': {
      const option = plainOption(value)
      return option === undefined || option.held === null
        ? undefined
        : formAt(check.value, option.held)
    }
    case 'Set': {
      // Its elements in insertion order, by position, as the oracle walks them.
      if (!(value instanceof Set)) return []
      let at = 0
      for (const element of value) {
        const found = formAt(check.element, element)
        if (found !== undefined) return below(index(at), found)
        at++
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

/** Whether `owner`'s own `key` is an enumerable data property, as a decoded value's present fields are. */
const isDataField = (owner: object, own: PropertyKey): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(owner, own)
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
}

/** The stored place of the first failure of `value`'s whole check under `check`; undefined where it passes. */
const wholeAt = (check: PortableCheck, value: unknown): Found =>
  issueAt(check, value) ?? formAt(check, value)

/** Whether `value`, which `check` admits, is in decoded form under it: the half of the whole check `admits` does not make. */
export const decoded = (check: PortableCheck, value: unknown): boolean =>
  formAt(check, value) === undefined

/**
 * The value held at `at` under `state`, read as a lifted child reads its
 * state, through a plain `Option`'s value; undefined where no value is there
 * (absent, null or none), which owes nothing. The root always holds `state`.
 */
const ownedAt = (
  at: ReadonlyArray<string>,
  state: unknown,
): { readonly value: unknown } | undefined => {
  if (at.length === 0) return { value: state }
  let current = state
  for (const segment of at) {
    const option = plainOption(current)
    if (option !== undefined) current = option.held
    if (current === null || typeof current !== 'object') return undefined
    current = isTable(current)
      ? current.toArray()[Number(segment)]
      : (current as Record<string, unknown>)[segment]
  }
  const option = plainOption(current)
  if (option !== undefined) current = option.held
  return current === null || current === undefined ? undefined : { value: current }
}

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
const storedPlace = (state: unknown, target: ReadonlyArray<string>): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (const name of target) {
    if (isTable(current)) {
      const row = current.toArray()[Number(name)]
      at.push(key(row, current.keyField))
      current = row
    } else if (Array.isArray(current)) {
      at.push(index(Number(name)))
      current = current[Number(name)]
    } else {
      at.push(field(name))
      current =
        typeof current === 'object' && current !== null
          ? (current as Record<string, unknown>)[name]
          : undefined
    }
  }
  return at
}

const nameOf = (segment: Segment): string => {
  switch (segment._tag) {
    case 'Field':
      return String(segment.name)
    case 'Index':
      return String(segment.index)
    case 'Key':
      return String(segment.key)
  }
}

const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length && prefix.every((segment, i) => nameOf(segment) === nameOf(path[i]!))

/**
 * The refusal of the state a lowered step's writes left: the first Schema it
 * keeps (`owners`, each a check and the place it is kept at, the root first)
 * whose whole check fails, as `Invalid` at the stored place, its `origin` the
 * first of `targets` (the step's writes, as listed) that reaches it, else the
 * first inside the Schema's place, else the selection of that place. A place
 * that holds no value owes nothing. Undefined where every check passes.
 */
export const written = (
  owners: ReadonlyArray<readonly [PortableCheck, ReadonlyArray<string>]>,
  state: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
): Why | undefined => {
  for (const [check, owned] of owners) {
    const held = ownedAt(owned, state)
    if (held === undefined) continue
    const found = wholeAt(check, held.value)
    if (found === undefined) continue
    const place = storedPlace(state, owned)
    const at = [...place, ...found]
    const stored = targets.map(target => [target, storedPlace(state, target)] as const)
    const reaching =
      stored.find(([, path]) => startsWith(at, path) || startsWith(path, at)) ??
      stored.find(([, path]) => startsWith(path, place))
    const origin: Origin =
      reaching === undefined ? { _tag: 'Selection', place } : { _tag: 'Write', target: reaching[0] }
    return { _tag: 'Invalid', origin, at }
  }
  return undefined
}
