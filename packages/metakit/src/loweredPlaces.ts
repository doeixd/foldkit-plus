/**
 * The places the lowered whole check (`loweredWritten.ts`) names in a state
 * a lowered step left: a write's target as a stored path, and where the
 * state holds an accessor (a getter or a setter), which a state never holds
 * and which the check refuses before it reads any part of the state, as the
 * oracle does (`wholeCheck.ts`'s `accessorAt`). An accessor is found by
 * property descriptors only, so none runs. It imports nothing of Effect, so
 * it cannot read what a `Redacted` hides: a page holds none, and one there is
 * refused at its place, never admitted unread.
 */
import type { Segment } from './loweredBase.js'
import { inherited, listPlaces } from './loweredRules.js'
import { tableRead } from './loweredWrittenTable.js'
import { isHashMap, isObject, membersOf, priorAt } from './seal.js'

/**
 * Whether `value` carries the type id Effect's `Redacted.isRedacted` tests.
 * `test/written-data.test.ts` refuses a `Redacted` through it, so a renamed
 * id fails there.
 */
const isRedacted = (value: object): boolean => '~effect/Redacted' in value
import type { PortableCheck } from './valueCheck.js'

type Found = ReadonlyArray<Segment> | undefined

const below = (segment: Segment, found: Found): Found =>
  found === undefined ? undefined : [segment, ...found]

/** `key` as a position of an array, where it is one. */
const positionOf = (key: PropertyKey): number | undefined => {
  if (typeof key !== 'string') return undefined
  const at = Number(key)
  return Number.isInteger(at) && at >= 0 && String(at) === key ? at : undefined
}

/**
 * The place of the first accessor `value` holds under `check`, in a walk in
 * own-key order, depth first, through every object's own properties, a set's
 * elements, a map's entries and a keyed table's rows (by their keys), where
 * the seal (`seal.ts`) looks. An own property of a `Set` or a `Map`, a field
 * a struct declares that `value` only inherits, and a `Redacted` count as
 * one. A part `check` declares is named as decoded
 * form names it (a struct's field, a list's position, a plain `Option`
 * through its value); any other by its key or position. Undefined where it
 * holds none.
 */
export const accessorAt = (
  check: PortableCheck | undefined,
  value: unknown,
  open: Set<object> = new Set(),
): Found => {
  if (!isObject(value) || open.has(value)) return undefined
  open.add(value)
  const found = partsAt(check, value, open)
  open.delete(value)
  return found
}

const partsAt = (check: PortableCheck | undefined, value: object, open: Set<object>): Found => {
  if (isRedacted(value)) return []
  let parts: ReadonlyArray<unknown> | undefined
  try {
    parts = membersOf(value)
  } catch {
    return ownAt({}, value, open)
  }
  if (parts !== undefined) {
    // A Set or a Map holds its members only (a HashMap's own properties are its nodes).
    const own = isHashMap(value) ? undefined : Reflect.ownKeys(value)[0]
    if (own !== undefined) return [{ _tag: 'Key', key: own }]
    if (!(value instanceof Set)) {
      for (let at = 0; at < parts.length; at += 2) {
        const found =
          accessorAt(undefined, parts[at], open) ?? accessorAt(undefined, parts[at + 1], open)
        if (found !== undefined) return below({ _tag: 'Key', key: parts[at] }, found)
      }
      return undefined
    }
    const element = namesOf(check).element
    for (let at = 0; at < parts.length; at++) {
      const found = below({ _tag: 'Index', index: at }, accessorAt(element, parts[at], open))
      if (found !== undefined) return found
    }
    return undefined
  }
  const table = tableRead(value)
  if (table !== undefined) {
    const { keyed } = namesOf(check)
    const row = keyed !== undefined && keyed.field === table.keyField ? keyed.row : undefined
    for (const each of table.rows()) {
      const key = priorAt(each, String(table.keyField))
      const found = below({ _tag: 'Key', key }, accessorAt(row, each, open))
      if (found !== undefined) return found
    }
    return undefined
  }
  return ownAt(namesOf(check), value, open)
}

/** A part a check names: its place below the value (none for an `Option`'s value) and its check. */
interface Named {
  readonly segment: Segment | undefined
  readonly check: PortableCheck | undefined
}

/** How a check names the parts of a value it reads; a part it does not name is named by its key or position. */
interface Names {
  readonly element?: PortableCheck
  readonly keyed?: { readonly field: string; readonly row: PortableCheck | undefined }
  readonly own?: (key: PropertyKey, index: number | undefined, length: number) => Named | undefined
  /** The fields a struct declares, which a value must hold as its own if it holds them. */
  readonly fields?: ReadonlyArray<{ readonly name: string }>
}

const namesOf = (check: PortableCheck | undefined): Names => {
  if (check === undefined) return {}
  switch (check._tag) {
    case 'Set':
      return { element: check.element }
    case 'Struct':
      return {
        own: key => {
          const declared = check.fields.find(each => each.name === key)
          return declared === undefined
            ? undefined
            : { segment: { _tag: 'Field', name: declared.name }, check: declared.check }
        },
        fields: check.fields,
      }
    case 'List': {
      if (check.keyed !== undefined) return { keyed: { field: check.keyed, row: check.rest[0] } }
      return {
        own: (_, index, length) =>
          index === undefined
            ? undefined
            : {
                segment: { _tag: 'Index', index },
                check: listPlaces(check.elements, check.rest, length).at(index).check,
              },
      }
    }
    case 'Option':
      // An `Option` is named through the value it holds.
      return {
        own: key => (key === 'value' ? { segment: undefined, check: check.value } : undefined),
      }
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
    case 'Union':
    case 'Tested':
      return {}
  }
}

/** The first accessor among `value`'s own properties, or below one of them, then the first declared field `value` only inherits. */
const ownAt = (names: Names, value: object, open: Set<object>): Found => {
  const length = Array.isArray(value) ? value.length : undefined
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined) continue
    const index = length === undefined ? undefined : positionOf(key)
    const { segment, check } = names.own?.(key, index, length ?? 0) ?? {
      segment: index === undefined ? { _tag: 'Key', key } : { _tag: 'Index', index },
      check: undefined,
    }
    if (!('value' in descriptor)) return segment === undefined ? [] : [segment]
    const found = accessorAt(check, descriptor.value, open)
    if (found !== undefined) return segment === undefined ? found : [segment, ...found]
  }
  const unowned = names.fields?.find(each => inherited(value, each.name))
  return unowned === undefined ? undefined : [{ _tag: 'Field', name: unowned.name }]
}

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
export const storedPlace = (
  state: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (const name of target) {
    const table = tableRead(current)
    if (table !== undefined) {
      const row = table.rows()[Number(name)]
      at.push({ _tag: 'Key', key: priorAt(row, String(table.keyField)) })
      current = row
    } else if (Array.isArray(current)) {
      at.push({ _tag: 'Index', index: Number(name) })
      current = priorAt(current, name)
    } else {
      at.push({ _tag: 'Field', name })
      current = priorAt(current, name)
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

/** Whether `path` begins with `prefix`, its segments compared by what they name. */
export const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length && prefix.every((segment, i) => nameOf(segment) === nameOf(path[i]!))
