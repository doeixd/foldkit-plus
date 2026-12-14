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
 * It reads a copy of the state it made (`loweredCopy.ts`), never the page's
 * value but once, and gives the copy as the step's next state.
 * `Compile` declines a Schema whose check has no plain form, so every check
 * here is one the oracle makes. It imports nothing of Effect.
 */
import { copyChecked } from './loweredCopy.js'
import {
  earlierAt,
  ownedAt,
  type Owners,
  plainOption,
  putOwned,
  startsWith,
  storedPlace,
} from './loweredPlaces.js'
import { holds, isDataField, listPlaces, obeys } from './loweredRules.js'
import type { Origin, Segment, Why } from './loweredBase.js'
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
  copying,
  type Copying,
  isObject,
  isPlainArray,
  isPlainRecord,
  isScalar,
  made,
  ours,
  oursAt,
  standsAsGiven,
  isStop,
  Stop,
} from './stateCopy.js'
import {
  asText,
  concat,
  descriptorOf,
  every,
  facts,
  find,
  hasOwn,
  isArray,
  isOf,
  map,
  type Marks,
  marks,
  ownKeys,
  prepend,
  put,
  same,
  setItems,
  setProto,
  some,
} from './platform.js'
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
      const option = plainOption(value)
      if (option === undefined) return []
      return option.held === null || issueAt(check.value, option.held) === undefined
        ? undefined
        : []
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
const formAt = (check: PortableCheck, value: unknown): Found => {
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
      const option = plainOption(value)
      return option === undefined || option.held === null
        ? undefined
        : formAt(check.value, option.held)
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
const dataAt = (check: PortableCheck, value: unknown): Found =>
  issueAt(check, value) ?? formAt(check, value)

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
const passes = (check: PortableCheck, earlier: unknown, value: unknown): boolean => {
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
  const keyOf = keyReader(field, check.selected === true, read)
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

/** What a lowered step's checks of its next state give: the copy they checked, which is the state, or why it is refused. */
export type Written =
  | { readonly ok: true; readonly state: unknown }
  | { readonly ok: false; readonly why: Why }

/**
 * The checks of the state a lowered step's writes left: each Schema it keeps
 * (`owners`, each a check and its place, the root first) checks a copy of
 * the value at its place, and the copy is put there. The first that fails
 * refuses the state as `Invalid` at the stored place (`Unreadable` where it
 * holds a value no copy rebuilds), its `origin` the first of `targets` that
 * reaches it, else the first inside the Schema's place, else that place's
 * selection. A place holding no value owes nothing. Where a place held,
 * `before` the step, a value MetaKit made and knows to pass, only what the
 * step changed is read. A `state` that is `before` itself hands back
 * `given`, the value the step was handed, as `Transition.step` hands it
 * (`standsAsGiven`); `before` is the copy of `given` the `State` stage made
 * (`copied`), whose copies (`copies`) the checks share.
 */
export const written = (
  owners: Owners,
  before: unknown,
  state: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
  given: unknown = before,
  copies: Copying = copying(),
): Written => {
  // A step whose writes changed nothing makes no state: it hands back the one it was given,
  // checked again where a part a copy made may have changed in place since.
  if (before !== undefined && same(state, before) && standsAsGiven(given))
    return { ok: true, state: given }
  let next = state
  for (let each = 0; each < owners.length; each++) {
    const check = owners[each]![0]
    const owned = owners[each]![1]
    const held = ownedAt(owners, each, next)
    if (held === undefined) continue
    const earlier = earlierAt(owners, each, before)
    const copy = copyChecked(check, held.value, earlier, copies)
    const failed = isStop<Segment>(copy)
      ? copy
      : passes(check, earlier, copy)
        ? undefined
        : dataAt(check, copy)
    if (failed !== undefined) {
      const place = storedPlace(next, owned)
      const at = concat(place, isStop<Segment>(failed) ? failed.at : failed)
      if (isStop<Segment>(failed) && failed.kind !== undefined) {
        return { ok: false, why: { _tag: 'Unreadable', stage: 'Written', at, kind: failed.kind } }
      }
      const stored = map(targets, target => ({ target, path: storedPlace(next, target) }))
      const reaching =
        find(stored, ({ path }) => startsWith(at, path) || startsWith(path, at)) ??
        find(stored, ({ path }) => startsWith(path, place))
      const origin: Origin =
        reaching === undefined
          ? { _tag: 'Selection', place }
          : { _tag: 'Write', target: reaching.target }
      return { ok: false, why: { _tag: 'Invalid', origin, at } }
    }
    // The root's copy is the state; a carried place's copy is put at its place, which the copy
    // before it made, so the candidate is never read again once it is copied.
    if (owned.length === 0) next = copy
    else if (copy !== held.value) next = putOwned(owned, next, copy)
  }
  return { ok: true, state: next }
}

/** Whether `value`, which `check` admits, is in decoded form under it: the half of the whole check `admits` does not make. */
export const decoded = (check: PortableCheck, value: unknown): boolean =>
  formAt(check, value) === undefined

/** What a lowered step's `Input` or `Supplied` stage reads: the copy its check then checks and every later stage reads; or why it is refused. */
export type Taken =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly why: Why }

/**
 * The read of a lowered step's `Input` or `Supplied` stage, as
 * `Transition.step` makes it: `value` read once, by its own data
 * properties, into a copy under `check`, which the stage's check (the
 * predicates `Compile` writes, then `decoded`) and every later stage read;
 * the caller's value is never read again. A read that throws or a value no
 * copy rebuilds refuses the step as `Unreadable` at `stage`, a part that is
 * not data as `stage`'s own refusal.
 */
export const taken = (check: PortableCheck, value: unknown, stage: 'Input' | 'Supplied'): Taken => {
  const copy = copyChecked(check, value, undefined, copying())
  if (!isStop<Segment>(copy)) return { ok: true, value: copy }
  return {
    ok: false,
    why:
      copy.kind === undefined
        ? { _tag: stage }
        : { _tag: 'Unreadable', stage, at: copy.at, kind: copy.kind },
  }
}

/** What a lowered step's `State` stage gives: the copy every later stage reads, and the copies its checks share; or why it is refused. */
export type Copied =
  | { readonly ok: true; readonly state: unknown; readonly copies: Copying }
  | { readonly ok: false; readonly why: Why }

/**
 * `value` with each part on the way to `at` read once, by its own data
 * properties, into a plain copy, where no Schema binds the root, so no stage
 * after `State` reads the page's value on the way to a kept place; what lies
 * beside the way is kept as it is, unread, and a value a copy made is taken
 * as it is. A part on the way that is not data (a getter) is the `Stop` that
 * refuses it, named from the root; a keyed table on the way, whose rows no
 * Schema declares, is refused as `Unreadable`; a read that throws is thrown,
 * for the stage to refuse.
 */
const spineOf = (at: ReadonlyArray<string>, value: unknown, from = 0): unknown => {
  if (from >= at.length || !isObject(value) || ours.has(value)) return value
  if (isTable(value)) return new Stop<Segment>([], 'a keyed list no Schema above it declares')
  const list = isArray(value)
  const out: object = list ? [] : {}
  const keys = ownKeys(value)
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]!
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined || descriptor.enumerable !== true) continue
    const name: Segment = list ? index(+asText(key)) : field(asText(key))
    if (!hasOwn(descriptor, 'value')) return new Stop<Segment>([name], undefined)
    const part = key === at[from] ? spineOf(at, descriptor.value, from + 1) : descriptor.value
    if (isStop<Segment>(part)) return part.under(name)
    put(out, key, part)
  }
  return out
}

/**
 * The `State` stage of a lowered step: the state it is `given`, read once
 * into a copy (each Schema it keeps copying the value at its place, the root
 * first), unchecked. A read that throws refuses it as `Unreadable`, a value
 * no copy rebuilds as `Unreadable` and a part that is not data as `Invalid`,
 * at the stored place, owed by its place's selection. Where no Schema binds
 * the root, the way to each place is copied too (`spineOf`).
 */
export const copied = (owners: Owners, given: unknown): Copied => {
  const copies = copying()
  // Where no Schema binds the root, the way to each kept place is copied first (`spineOf`).
  const unbound = owners[0] !== undefined && owners[0][1].length > 0
  let next = given
  for (let each = 0; each < owners.length; each++) {
    const owned = owners[each]![1]
    let copy: unknown
    try {
      if (unbound) {
        const spine = spineOf(owned, next)
        if (isStop<Segment>(spine)) {
          const place = storedPlace(next, owned)
          return {
            ok: false,
            why:
              spine.kind === undefined
                ? { _tag: 'Invalid', origin: { _tag: 'Selection', place }, at: spine.at }
                : { _tag: 'Unreadable', stage: 'State', at: spine.at, kind: spine.kind },
          }
        }
        next = spine
      }
      const held = ownedAt(owners, each, next)
      if (held === undefined) continue
      copy = copyChecked(owners[each]![0], held.value, undefined, copies)
      if (!isStop<Segment>(copy) && copy !== held.value)
        next = owned.length === 0 ? copy : putOwned(owned, next, copy)
    } catch {
      return {
        ok: false,
        why: {
          _tag: 'Unreadable',
          stage: 'State',
          at: storedPlace(next, owned),
          kind: 'a value whose reading throws',
        },
      }
    }
    if (isStop<Segment>(copy)) {
      const place = storedPlace(next, owned)
      const at = concat(place, copy.at)
      return {
        ok: false,
        why:
          copy.kind === undefined
            ? { _tag: 'Invalid', origin: { _tag: 'Selection', place }, at }
            : { _tag: 'Unreadable', stage: 'State', at, kind: copy.kind },
      }
    }
  }
  return { ok: true, state: next, copies }
}
