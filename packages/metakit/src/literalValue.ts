/**
 * What a literal holds: its plain lists and records by content, in a frozen
 * copy, each part read once by its descriptor, so what is checked is what is
 * held and what was given stays the caller's to change.
 *
 * An `Option` that is the whole of a literal built by hand is held as a term reads one, its value
 * or null. One inside it is held as it is: no Schema says what it means there. Any other
 * object (a `Date`, a set), which only partial evaluation and
 * a node built by hand put in a literal, is held as it is: readers name it by
 * its identity (`nodeKey.ts`), so nothing they remember speaks of what it
 * holds. Text, and the name of a field, is held as a term reads it: a lone
 * surrogate as U+FFFD. A row with its related rows, under a symbol, is copied and named with
 * them. A term a caller writes holds none (`outside`, given by `literal`).
 */
import { Option } from 'effect'
import { effectOption } from './loweredOption.js'
import { isPart, PARTIAL_LIST } from './loweredTable.js'
import { isAuthentic } from './made.js'
import {
  descriptorOf,
  facts,
  type Facts,
  freeze,
  hasOwn,
  isArray,
  isFrozen,
  max,
  objectProto,
  ownKeys,
  protoOf,
  put,
} from './platform.js'
import { SAME_TEXT, wellFormed } from './portable.js'
import { isPlainArray, isPlainRecord, made } from './stateCopyMarks.js'
import { MOST_NESTED } from './termLimits.js'

/** Why a value outside MetaKit's value domain is refused. */
export type Outside = (value: unknown) => string

type Domain =
  | { readonly outside: Outside }
  | {
      readonly outside: undefined
      readonly instance: (value: unknown, refuse: (why: string) => never) => unknown
    }

interface Walk {
  /** The copy of each value met, or this, while the walk is inside it. */
  readonly copies: Facts<object, unknown>
  /** How many lists and records deep each copy is, itself counted. */
  readonly depths: Facts<object, number>
  readonly domain: Domain
  /** Why the walk stopped; undefined where a read threw. */
  why?: string | undefined
}

const copyOf = (value: unknown, walk: Walk, inside = false): unknown => {
  const { copies, depths, domain } = walk
  const { outside } = domain
  const refuse = (why = outside?.(value)): never => {
    walk.why = why
    throw walk
  }
  if (typeof value === 'string') return wellFormed(value)
  if (value === null || ['number', 'boolean'].includes(typeof value)) return value
  const list = isArray(value)
  if (
    typeof value !== 'object' ||
    !(list ? isPlainArray(value) : isPlainRecord(value)) ||
    (outside !== undefined && isAuthentic('node', value))
  ) {
    if (outside !== undefined || list || typeof value === 'function') return refuse()
    // At the top, as a term reads one: its value, or null. Inside, no Schema says what it means, and it stays what it is.
    const option = effectOption(value)
    if (inside && option !== undefined && option.read !== 'accessor')
      return option.read === 'none' ? value : freeze(Option.some(copyOf(option.held, walk, true)))
    if (option !== undefined)
      return option.read === 'some'
        ? copyOf(option.held, walk)
        : option.read === 'none'
          ? null
          : refuse()
    return domain.instance(value, refuse)
  }
  const known = copies.get(value)
  if (known === walk) refuse('must not contain itself: a cyclic object has no finite value')
  if (known !== undefined) return known
  if (outside === undefined && made.has(value)) return value
  copies.set(value, walk)
  const keys = ownKeys(value)
  const out: object = list ? [] : {}
  let still = outside === undefined && isFrozen(value) && (list || protoOf(value) === objectProto)
  let depth = 1
  for (const [at, key] of keys.entries()) {
    const read = descriptorOf(value, key)
    // A list's own keys are its positions in order, then `length`: a hole or a property of another name breaks the run.
    if (list && key === 'length' && at === keys.length - 1 && read?.value === at) continue
    if (
      read?.enumerable !== true ||
      !hasOwn(read, 'value') ||
      (list && key !== `${at}`) ||
      (outside !== undefined && typeof key !== 'string')
    )
      refuse()
    const name = typeof key === 'string' ? wellFormed(key) : key
    if (hasOwn(out, name)) refuse(`must not hold ${SAME_TEXT}`)
    const part = copyOf(read!.value, walk, true)
    // Defined, not assigned: `__proto__` as an own key is a field, and no inherited setter runs.
    put(out, name, part)
    still &&= part === read!.value && name === key
    depth = max(depth, 1 + (depths.get(part as object) ?? 0))
  }
  if (outside !== undefined) {
    if (depth > MOST_NESTED) refuse(`must not nest lists and records more than ${MOST_NESTED} deep`)
    made.add(out) // no part of it can change, so the next literal holds it as it is
  }
  if (still) {
    // No part of it can change, so it is its own copy: a phase or a lifted child is known by who it is.
    copies.set(value, value)
    return value
  }
  freeze(out)
  copies.set(value, out)
  depths.set(out, depth)
  return out
}

const copy = (value: unknown, domain: Domain): unknown => {
  const walk: Walk = { copies: facts(), depths: facts(), domain }
  try {
    return copyOf(value, walk)
  } catch {
    throw new Error(
      `[metakit] a literal ${walk.why ?? 'must be data that can be read once and copied'}`,
    )
  }
}

/** Public expressions take only data. A node written by hand may hold an instance by identity. */
export const dataValue = (value: unknown, outside: Outside): unknown => copy(value, { outside })

/** A call's literal arguments can share a child across otherwise distinct roots. */
export const dataValues = (outside: Outside) => {
  const walk: Walk = { copies: facts(), depths: facts(), domain: { outside } }
  return (value: unknown, name: string) => {
    try {
      return copyOf(value, walk)
    } catch {
      throw new Error(`[metakit/fn] argument "${name}" ${walk.why ?? 'could not be read as data'}`)
    }
  }
}

const held: Domain = {
  outside: undefined,
  instance(value, refuse) {
    if (isPart(value)) refuse('must not contain ' + PARTIAL_LIST)
    return value
  },
}

export const literalValue = (value: unknown): unknown => copy(value, held)
