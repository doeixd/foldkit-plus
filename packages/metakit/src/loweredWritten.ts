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
import { isTable, readerOf } from './loweredTable.js'
import {
  freshRows,
  keyReader,
  keysDistinct,
  keysHeld,
  type ListCheck,
  listOf,
  tableRead,
  tableRow,
} from './loweredWrittenTable.js'
import {
  Fails,
  frozen,
  isObject,
  isPlainArray,
  isScalar,
  least,
  Passes,
  priorAt,
  seal,
  Sealed,
  type Verdict,
} from './seal.js'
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
      const list = listOf(check, value)
      if (list === undefined) return []
      const { rows, table } = list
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
      // The oracle rebuilds a keyed list from its rows, refusing a key two hold or one no row may hold.
      if (
        check.keyed !== undefined &&
        table !== undefined &&
        !keysDistinct(check.keyed, check.selected === true, table)
      ) {
        return []
      }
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
      const rows = listOf(check, value)?.rows ?? []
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

const passedUnder = new WeakMap<PortableCheck, WeakSet<object>>() // state: the sealed objects that passed a check, which a later step starts from; each dies with its value

const passedOf = (check: PortableCheck): WeakSet<object> => {
  const known = passedUnder.get(check)
  if (known !== undefined) return known
  const made = new WeakSet<object>()
  passedUnder.set(check, made)
  return made
}

/** The whole check of `value`, sealed first so every read of it answers alike. */
const wholeVerdict = (check: PortableCheck, value: object): Verdict => {
  const sealed = seal(value)
  return wholeAt(check, value) !== undefined ? Fails : sealed ? Sealed : Passes
}

/**
 * What the whole check of `check` shows of `value`, `earlier` the value its
 * place held before the step: a sealed object known to pass passes; a struct
 * and a list with no rules read their parts, a scalar part taken as before
 * where `earlier` (sealed and passing) holds it there; a keyed list reads the
 * rows it holds that `earlier` did not; every other check reads the value whole.
 */
const verdict = (check: PortableCheck, earlier: unknown, value: unknown): Verdict => {
  if (!isObject(value)) {
    if (wholeAt(check, value) !== undefined) return Fails
    return typeof value === 'function' ? Passes : Sealed
  }
  const known = passedOf(check)
  if (known.has(value)) return Sealed
  const was = (): object | undefined => trusted(check, known, earlier, value)
  let shown: Verdict | undefined
  switch (check._tag) {
    case 'Struct':
      shown = structVerdict(check, earlier, was, value)
      break
    case 'List':
      shown = listVerdict(check, earlier, was, value)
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
  shown ??= wholeVerdict(check, value)
  if (shown === Sealed) known.add(value)
  return shown
}

/** `earlier` where it is sealed and passes `check`, shown now where it is not known; undefined otherwise. */
const trusted = (
  check: PortableCheck,
  known: WeakSet<object>,
  earlier: unknown,
  value: object,
): object | undefined => {
  if (!isObject(earlier) || earlier === value) return undefined
  if (known.has(earlier)) return earlier
  try {
    return verdict(check, undefined, earlier) === Sealed ? earlier : undefined
  } catch {
    return undefined
  }
}

type StructCheck = Extract<PortableCheck, { readonly _tag: 'Struct' }>

/** A struct's check from its fields', where it holds every field it declares; undefined otherwise. */
const structVerdict = (
  check: StructCheck,
  earlier: unknown,
  was: () => object | undefined,
  value: object,
): Verdict | undefined => {
  if (check.fields.length === 0 || !isPlain(value) || !frozen(value)) {
    return undefined
  }
  for (const own of Reflect.ownKeys(value)) if (!isDataField(value, own)) return Fails
  const record = value as Record<string, unknown>
  const prior = was() as Record<string, unknown> | undefined
  let shown: Verdict = Sealed
  for (const each of check.fields) {
    if (!Object.hasOwn(value, each.name)) return undefined
    const item = record[each.name]
    if (
      prior !== undefined &&
      isScalar(item) &&
      Object.hasOwn(prior, each.name) &&
      Object.is(prior[each.name], item)
    ) {
      continue
    }
    const before = prior === undefined ? priorAt(earlier, each.name) : prior[each.name]
    const part = verdict(each.check, before, item)
    if (part === Fails) return Fails
    shown = least(shown, part)
  }
  return shown
}

/** A list's check from its places', where it has no rules and holds every place; a keyed list's from its new rows. */
const listVerdict = (
  check: ListCheck,
  earlier: unknown,
  was: () => object | undefined,
  value: object,
): Verdict | undefined => {
  if (check.rules.length > 0) return undefined
  if (check.keyed !== undefined) return rowsVerdict(check, was, value)
  if (!isPlainArray(value) || check.rest.length === 0) return undefined
  if (value.length < check.elements.length + check.rest.length - 1 || !frozen(value))
    return undefined
  const places = listPlaces(check.elements, check.rest, value.length)
  const known = was()
  // A place's check follows the length, so a scalar is taken as before only at one length.
  const prior = isPlainArray(known) && known.length === value.length ? known : undefined
  let shown: Verdict = Sealed
  for (let at = 0; at < value.length; at++) {
    if (!isDataField(value, String(at))) return Fails
    const item = value[at]
    if (prior !== undefined && isScalar(item) && Object.is(prior[at], item)) continue
    const before = prior === undefined ? priorAt(known ?? earlier, String(at)) : prior[at]
    const part = verdict(places.at(at).check, before, item)
    if (part === Fails) return Fails
    shown = least(shown, part)
  }
  return shown
}

/**
 * A keyed list's check from the rows it holds that the list before did not,
 * where this copy of the package vouches for both tables; else its
 * whole check, sealed where every row freezes and the index finds each by
 * the key read from it. A table not vouched for is checked wherever it occurs.
 */
const rowsVerdict = (
  check: ListCheck,
  was: () => object | undefined,
  value: object,
): Verdict | undefined => {
  const field = check.keyed
  const read = tableRead(value)
  const vouched = read?.vouched
  if (field === undefined || read === undefined || vouched === undefined) return undefined
  if (read.keyField !== field || check.elements.length > 0 || check.rest.length !== 1) {
    return undefined
  }
  // A key the check cannot read is refused by the whole check.
  const keyOf = keyReader(field, check.selected === true, read)
  if (keyOf === undefined) return undefined
  const prior = was()
  if (prior === undefined || !isTable(prior) || readerOf(prior) === undefined) {
    const sealed = read.rows().every(row => seal(row))
    if (wholeAt(check, value) !== undefined) return Fails
    return sealed && keysHeld(keyOf, vouched) ? Sealed : Passes
  }
  const fresh = freshRows(keyOf, vouched, prior)
  if (fresh === undefined) return undefined
  let shown: Verdict = Sealed
  for (const row of fresh) {
    const sealed = seal(row)
    if (wholeAt(check.rest[0]!, row) !== undefined) return Fails
    if (!sealed) shown = Passes
  }
  return shown
}

/** Whether `value` passes `check`, read from what the place held before the step where that is known; false where a read throws. */
const passesFrom = (check: PortableCheck, earlier: unknown, value: unknown): boolean => {
  try {
    return verdict(check, earlier, value) !== Fails
  } catch {
    return false
  }
}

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
      ? tableRow(current, segment)
      : (current as Record<string, unknown>)[segment]
  }
  const option = plainOption(current)
  if (option !== undefined) current = option.held
  return current === null || current === undefined ? undefined : { value: current }
}

/** What `at` held before the step, read only for a shortcut: undefined where nothing is there or a read throws. */
const earlierAt = (at: ReadonlyArray<string>, before: unknown): unknown => {
  try {
    return ownedAt(at, before)?.value
  } catch {
    return undefined
  }
}

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
const storedPlace = (state: unknown, target: ReadonlyArray<string>): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (const name of target) {
    const table = tableRead(current)
    if (table !== undefined) {
      const row = table.rows()[Number(name)]
      at.push(key(row, String(table.keyField)))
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
 * `before` is the state the step began from: where a place held a value known
 * to pass, only what the step changed is read. Each plain object and array a
 * check reads is frozen first, so a state changed in place is never trusted.
 */
export const written = (
  owners: ReadonlyArray<readonly [PortableCheck, ReadonlyArray<string>]>,
  before: unknown,
  state: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
): Why | undefined => {
  for (const [check, owned] of owners) {
    const held = ownedAt(owned, state)
    if (held === undefined) continue
    if (passesFrom(check, earlierAt(owned, before), held.value)) continue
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
