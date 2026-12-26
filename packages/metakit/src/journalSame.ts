/**
 * Whether any two values a journal or a history holds are one to every reader;
 * a value of a kind it cannot look into is one with none, or named as unread
 * (`Reading`). A journal asks it of what it stored and read back, and
 * `History.verify` of what a step answered. It keeps apart what the language's
 * equality and a stored form join: `-0` and `0`, a field left out and one
 * holding `undefined`, an `Option` and a record of its shape. The rows a row was
 * given of a relation are no part of it (`foldMade.ts`), and are left out.
 */
import { BigDecimal, Equal, Option, Redacted, Schema } from 'effect'
import {
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectRedacted,
} from './effectValue.js'
import { effectOption } from './loweredOption.js'
import { readerOf } from './loweredTable.js'
import { isHeldList } from './pathStore.js'
import {
  arrayProto,
  dateTime,
  descriptorOf,
  hasOwn,
  isArray,
  mapItems,
  mapProto,
  objectProto,
  ownKeys,
  protoOf,
  same,
  setItems,
  setProto,
  table,
  type Table,
} from './platform.js'
import { isRelationSlot } from './foldMade.js'
import { isStandIn } from './redactedStandIn.js'
import { isObject, settled } from './stateCopyMarks.js'
import type { KeyedTable } from './keyedTable.js'

/** The deepest nesting compared; a cycle passes it. */
const MAX_DEPTH = 512

/** How many pairs that are not alike one comparison tries, over all its sets and maps. */
const MAX_TRIES = 10_000

/** What is said of a value the comparison does not look into on its own account. */
export interface Reading {
  /**
   * Two live secrets: apart whatever they hold, or compared by it. Of the two only `a`, the record,
   * may leave the content out: `withheld` is told of each one passed over so. A `b` without it is another secret.
   */
  readonly secrets: 'apart' | { readonly withheld: () => void }
  /** A value of a kind that cannot be looked into: apart from any other, or passed over. */
  readonly unread: 'apart' | 'passed'
}
const STRICT: Reading = { secrets: 'apart', unread: 'apart' }

const unread = (reading: Reading): Place | undefined =>
  reading.unread === 'passed' ? undefined : HERE

type Place = ReadonlyArray<string>
const HERE: Place = []

const inside = (key: string, found: Place | undefined): Place | undefined =>
  found === undefined ? undefined : [key, ...found]

const lists = (
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
  depth: number,
  reading: Asked,
): Place | undefined => {
  if (a.length !== b.length) return HERE
  for (let i = 0; i < a.length; i++) {
    const found = inside(`${i}`, differs(a[i], b[i], depth, reading))
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * What is known of a value as text, by which an item of a set or a map finds
 * its partner without asking every other. Two that are one have one text;
 * whether two of one text are one is the comparison's to say. `whole` is false
 * where the value holds a part that cannot be looked into (written `?`): it may
 * be passed over beside a value of another text.
 */
interface Hint {
  readonly text: string
  readonly whole: boolean
}

/** A reading, and the hint of each object met: one inside many sets is read once. */
interface Asked extends Reading {
  readonly hints: Table<object, Hint>
  /** How many more pairs may be tried and found unlike (`MAX_TRIES`). */
  tries: number
}

const leaf = (text: string): Hint => ({ text, whole: true })
const UNREAD: Hint = { text: '?', whole: false }

const joined = (kind: string, parts: ReadonlyArray<Hint>): Hint => ({
  text: `${kind}(${parts.map(({ text }) => text).join()})`,
  whole: parts.every(({ whole }) => whole),
})

/** Of parts that have no order. */
const gathered = (kind: string, parts: Array<Hint>): Hint =>
  joined(
    kind,
    parts.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0)),
  )

const hintsOf = <A>(items: ArrayLike<A>, of: (item: A) => Hint): Array<Hint> => {
  const parts: Array<Hint> = []
  // A list of the platform's has none of an array's methods, so that no caller's code runs for it.
  for (let i = 0; i < items.length; i++) parts.push(of(items[i]!))
  return parts
}

const entryHint = ([key, held]: readonly [unknown, unknown], depth: number, asked: Asked): Hint =>
  joined('', [hintOf(key, depth, asked), hintOf(held, depth, asked)])

const hintOf = (value: unknown, depth: number, asked: Asked): Hint => {
  if (typeof value === 'function') return UNREAD
  if (typeof value === 'string') return leaf(JSON.stringify(value))
  if (!isObject(value)) return leaf(`${typeof value} ${same(value, -0) ? '-0' : String(value)}`)
  if (depth >= MAX_DEPTH) throw new Error('too deep to compare')
  const known = asked.hints.get(value)
  if (known !== undefined) return known
  const hint = objectHint(value, depth + 1, asked)
  asked.hints.set(value, hint)
  return hint
}

/** The keys of what `value` itself holds. */
const keysOf = (value: object): ReadonlyArray<PropertyKey> =>
  ownKeys(value).filter(key => !isRelationSlot(key))

/** By the same kinds as `objects`; what a built-in was given besides what it holds is left to that. */
const objectHint = (value: object, depth: number, asked: Asked): Hint => {
  const inner = (held: unknown): Hint => hintOf(held, depth, asked)
  if (isTable(value)) {
    const reader = readerOf(value)
    return joined('table', reader === undefined ? [] : hintsOf(reader.rows(value), inner))
  }
  const proto: unknown = protoOf(value)
  if (proto === setProto) return gathered('set', hintsOf(setItems(value), inner))
  if (proto === mapProto) {
    return gathered(
      'map',
      hintsOf(mapItems(value), entry => entryHint(entry, depth, asked)),
    )
  }
  const time = dateTime(value)
  if (time !== undefined) return leaf(`date ${time}`)
  if (isEffectDecimal(value)) {
    const { value: digits, scale } = BigDecimal.normalize(value)
    return leaf(`decimal ${digits} ${scale}`)
  }
  if (value instanceof URL) return leaf(`url ${JSON.stringify(value.href)}`)
  // The hint dies with the comparison: nothing shows it.
  if (isEffectRedacted(value)) {
    if (isStandIn(value)) return UNREAD
    return asked.secrets === 'apart'
      ? leaf('secret')
      : joined('secret', [inner(Redacted.value(value))])
  }
  const kind = isPlain(proto)
    ? 'record'
    : proto === arrayProto
      ? 'list'
      : (effectOption(value)?.read ?? (shown(value, proto) ? 'class' : undefined))
  if (kind === undefined) return UNREAD
  return gathered(
    kind,
    keysOf(value).map(key => {
      const held = descriptorOf(value, key)
      return joined(JSON.stringify(String(key)), [
        held !== undefined && hasOwn(held, 'value') ? inner(held.value) : UNREAD,
      ])
    }),
  )
}

/**
 * Whether two collections with no order hold the same, whatever order each has it
 * in: each item of `a` is paired with one of `b` that no other took. Two that
 * have one text and are not one value (a date and its text) pair with none, so
 * the kinds of the items count as they do anywhere else.
 *
 * An item takes a partner of its own hint, which every partner it could have
 * shares where the hint is whole. Where one is not, what cannot be looked into
 * is passed for any value, and may have taken a partner that the next item
 * cannot do without (a getter passes for 1 and for 2): the item left over asks
 * those seated before it to move. So a way to pair them all is found if there is
 * one, within `MAX_TRIES`; an item whose partner was still to be tried then is
 * as one that cannot be looked into. No two that are looked into in full are
 * compared but where their hints are one: whoever sends the items does not
 * choose how long this takes.
 */
const paired = <A>(
  a: ArrayLike<A>,
  b: ArrayLike<A>,
  hintFor: (item: A) => Hint,
  alike: (a: A, b: A) => boolean,
  asked: Asked,
): Place | undefined => {
  if (a.length !== b.length) return HERE
  /** For each place of `b`, the place of `a` that took it. */
  const taken: Array<number | undefined> = []
  /** For each place of `a`, the place of `b` it took. */
  const seats: Array<number | undefined> = []
  const take = (i: number, j: number) => {
    taken[j] = i
    seats[i] = j
  }
  // `a` and `b` have none of an array's methods, so that no caller's code runs for them.
  const hinted = table<string, Array<number>>()
  const places: Array<number> = []
  let whole = true
  let gaveUp = false
  const unlike = (i: number, j: number): boolean => {
    if (alike(a[i]!, b[j]!)) return false
    if (asked.tries-- <= 0) gaveUp = true
    return true
  }
  for (let j = b.length - 1; j >= 0; j--) {
    const hint = hintFor(b[j]!)
    whole = whole && hint.whole
    places.push(j)
    const known = hinted.get(hint.text)
    if (known === undefined) hinted.set(hint.text, [j])
    else known.push(j)
  }
  const seat = (i: number): boolean => {
    const hint = hintFor(a[i]!)
    whole = whole && hint.whole
    const near = hinted.get(hint.text) ?? []
    for (let at = near.length - 1; at >= 0 && !gaveUp; at--) {
      const j = near[at]!
      if (taken[j] !== undefined || unlike(i, j)) continue
      take(i, j)
      near.splice(at, 1)
      return true
    }
    return false
  }
  const reseat = (left: number): boolean => {
    /** For each place of `b` asked for, who asked. */
    const askedBy = table<number, number>()
    const asking = [left]
    let unasked = places
    for (let at = 0; at < asking.length; at++) {
      const i = asking[at]!
      const rest: Array<number> = []
      for (const j of unasked) {
        if (gaveUp) return false
        if (unlike(i, j)) {
          rest.push(j)
          continue
        }
        askedBy.set(j, i)
        const holder = taken[j]
        if (holder !== undefined) {
          asking.push(holder)
          continue
        }
        // A free place: each of those who asked moves to the place it asked for.
        let free: number | undefined = j
        while (free !== undefined) {
          const mover: number = askedBy.get(free)!
          const before: number | undefined = seats[mover]
          take(mover, free)
          free = before
        }
        return true
      }
      unasked = rest
    }
    return false
  }
  for (let i = 0; i < a.length; i++) {
    if (seat(i) || (!whole && reseat(i))) continue
    return gaveUp ? unread(asked) : HERE
  }
  return undefined
}

const members = (a: object, b: object, depth: number, reading: Asked): Place | undefined =>
  paired(
    setItems(a),
    setItems(b),
    item => hintOf(item, depth, reading),
    (one, other) => differs(one, other, depth, reading) === undefined,
    reading,
  )

const entries = (a: object, b: object, depth: number, reading: Asked): Place | undefined =>
  paired(
    mapItems(a),
    mapItems(b),
    entry => entryHint(entry, depth, reading),
    (one, other) =>
      differs(one[0], other[0], depth, reading) === undefined &&
      differs(one[1], other[1], depth, reading) === undefined,
    reading,
  )

/** What a decimal holds its number in: two of one number may hold it by another scale. */
const DECIMAL: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/** The first property of their own, but for `compared`, that is not alike. */
const properties = (
  a: object,
  b: object,
  depth: number,
  reading: Asked,
  compared: ReadonlyArray<PropertyKey> = [],
): Place | undefined => {
  const rest = (value: object) => keysOf(value).filter(key => !compared.includes(key))
  const keys = rest(a)
  const others = rest(b)
  if (others.length !== keys.length) {
    const only = others.find(key => !hasOwn(a, key)) ?? keys.find(key => !hasOwn(b, key))
    return only === undefined ? HERE : [String(only)]
  }
  for (const key of keys) {
    const left = descriptorOf(a, key)
    const right = descriptorOf(b, key)
    if (left === undefined || right === undefined || left.enumerable !== right.enumerable) {
      return [String(key)]
    }
    const found =
      hasOwn(left, 'value') && hasOwn(right, 'value')
        ? differs(left.value, right.value, depth, reading)
        : unread(reading)
    if (found !== undefined) return [String(key), ...found]
  }
  return undefined
}

const tables = (a: KeyedTable, b: KeyedTable, depth: number, reading: Asked): Place | undefined => {
  const left = readerOf(a)
  const right = readerOf(b)
  if (left === undefined || right === undefined) return HERE
  if (
    protoOf(a) !== protoOf(b) ||
    a.keyField !== b.keyField ||
    a.structured !== b.structured ||
    descriptorOf(a, 'whole')?.value !== descriptorOf(b, 'whole')?.value
  ) {
    return HERE
  }
  return lists(left.rows(a), right.rows(b), depth, reading)
}

const isTable = (value: object): value is KeyedTable =>
  readerOf(value) !== undefined || isHeldList(value)

const isPlain = (proto: unknown): boolean => proto === objectProto || proto === null

const objects = (a: object, b: object, depth: number, reading: Asked): Place | undefined => {
  if (isTable(a) && isTable(b)) return tables(a, b, depth, reading)
  const proto: unknown = protoOf(a)
  const other: unknown = protoOf(b)
  if (isPlain(proto) && isPlain(other)) return properties(a, b, depth, reading)
  if (proto !== other) return HERE
  if (proto === arrayProto)
    return isArray(a) && isArray(b) ? properties(a, b, depth, reading) : HERE
  // What a built-in holds is in no property of its own: one it has was given to it, and is compared too.
  if (proto === setProto) {
    return members(a, b, depth, reading) ?? properties(a, b, depth, reading)
  }
  if (proto === mapProto) return entries(a, b, depth, reading) ?? properties(a, b, depth, reading)
  const left = effectOption(a)
  if (left !== undefined) {
    const right = effectOption(b)
    if (left.read !== right?.read) return HERE
    const found =
      left.read === 'some' && right.read === 'some'
        ? differs(left.held, right.held, depth, reading)
        : undefined
    return found ?? properties(a, b, depth, reading)
  }
  const time = dateTime(a)
  if (time !== undefined) return same(time, dateTime(b)) ? properties(a, b, depth, reading) : HERE
  if (isEffectDecimal(a)) {
    return isEffectDecimal(b) && Equal.equals(a, b)
      ? properties(a, b, depth, reading, DECIMAL)
      : HERE
  }
  if (a instanceof URL) {
    return b instanceof URL && a.href === b.href ? properties(a, b, depth, reading) : HERE
  }
  if (isEffectRedacted(a)) return redacted(a, b, depth, reading)
  // What any other holds may be in no property a reader could be shown.
  if (!shown(a, proto)) return unread(reading)
  return properties(a, b, depth, reading)
}

/** Whether all that `value` holds is in properties of its own: an instance of a `Schema.Class`, a duration or a time of Effect's. */
const shown = (value: object, proto: unknown): boolean =>
  Schema.isSchema(descriptorOf(proto as object, 'constructor')?.value) ||
  isEffectDuration(value) ||
  isEffectDateTime(value)

/** A secret's own value is compared as any other is, and never shown. */
const redacted = (a: object, b: object, depth: number, reading: Asked): Place | undefined => {
  const { secrets } = reading
  if (secrets === 'apart' || !isEffectRedacted(a) || !isEffectRedacted(b)) return HERE
  if (isStandIn(a)) {
    secrets.withheld()
    return undefined
  }
  if (isStandIn(b)) return HERE
  return differs(Redacted.value(a), Redacted.value(b), depth, reading) === undefined
    ? undefined
    : HERE
}

const differs = (a: unknown, b: unknown, depth: number, reading: Asked): Place | undefined => {
  if (same(a, b) && settled(a)) return undefined
  if (typeof a === 'function' && typeof b === 'function') return unread(reading)
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return HERE
  if (depth >= MAX_DEPTH) throw new Error('too deep to compare')
  return objects(a, b, depth + 1, reading)
}

/**
 * The first place at which `a` and `b` are not one value to every reader; none
 * where they are: the same kind of object with the same own properties, sets
 * and maps holding the same in any order, a keyed list of the same kind and completeness
 * with the same rows, dates at the same time. `reading` says what holds for a
 * live secret, whose own difference is placed at the secret, and for a value
 * whose contents cannot be shown.
 */
export const liveDifference = (
  a: unknown,
  b: unknown,
  reading: Reading = STRICT,
): Option.Option<ReadonlyArray<string>> => {
  try {
    return Option.fromUndefinedOr(
      differs(a, b, 0, { ...reading, hints: table(), tries: MAX_TRIES }),
    )
  } catch {
    // It nests too deep, or refused to be read: no more is known of it than of any other unread value.
    return Option.fromUndefinedOr(unread(reading))
  }
}

/** Whether `a` is `b` to every reader. */
export const sameLive = (a: unknown, b: unknown): boolean => Option.isNone(liveDifference(a, b))
