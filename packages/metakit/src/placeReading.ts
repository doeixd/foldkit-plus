/**
 * A value read by its place, to every depth, and the reading a term holds of
 * one: the stored value beside the guide that reads it, a part converted when
 * the part is asked for. A write to a place read alike stores the value
 * itself where it holds only what is declared, so nothing a term did not
 * change is made again.
 *
 * Nothing reads by these yet: step 3 F of the plan switches every reader.
 */
import { Option, type SchemaAST } from 'effect'
import { shapeOnce } from './copyWalk.js'
import { toLogicalValue } from './logicalDomain.js'
import { childOf, eachOf, entryOf, insideOption, type Guided } from './logicalGuide.js'
import { effectOption } from './loweredOption.js'
import type { KeyedTable } from './keyedTable.js'
import { isTable, listAt } from './loweredTable.js'
import { Refusal } from './nodeOps.js'
import { SAME_TEXT } from './termText.js'
import { literalGuideOf, readGuideOf } from './placeGuide.js'
import { arrayProto, isArray, objectProto, protoOf } from './platform.js'
import type { OwnShape } from './plainOption.js'
import { wellFormed } from './portable.js'

const read = (value: unknown, guide: Guided, shape?: OwnShape): unknown =>
  toLogicalValue(value, 'path', { guide, shape, allowNonFinite: true })

/** What a place of `ast` holds, as a value of a term to every depth, or the refusal of what no term holds. */
export const readWhole = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  read(stored, readGuideOf(ast), shape)

/**
 * `literal`, written beside a place of `ast`, with null for each field it
 * leaves out that may hold nothing, at every depth. A field that may not is
 * refused by name, as is one the Schema does not declare and a literal no one
 * alternative of a union completes. A list written for a set is its canonical
 * list. A dictionary and a place of any value keep
 * theirs as written: a key left out of one is another value.
 */
export const completedBy = (ast: SchemaAST.AST, literal: unknown): unknown =>
  read(literal, literalGuideOf(ast))

/** A stored list or record and how it is read. Made by `readBy` alone, and known by its private field. */
class Reading {
  readonly #stored: object
  readonly #guide: Guided
  readonly #shape: OwnShape
  constructor(stored: object, guide: Guided, shape: OwnShape) {
    this.#stored = stored
    this.#guide = guide
    this.#shape = shape
  }

  static is(value: unknown): value is Reading {
    return typeof value === 'object' && value !== null && #stored in value
  }

  whole(): unknown {
    return read(this.#stored, this.#guide, this.#shape)
  }

  /** The list it reads, in place; none where it reads a record. */
  list(): Option.Option<ReadonlyArray<unknown> | KeyedTable> {
    const stored: unknown = this.#stored
    return isArray(stored) || isTable(stored) ? Option.some(stored) : Option.none()
  }

  row(index: number): unknown {
    const stored: unknown = this.#stored
    if (isTable(stored)) return enter(listAt(stored, index), eachOf(this.#guide), this.#shape)
    return this.field(`${index}`)
  }

  field(name: string): unknown {
    const key = storedName(this.#stored, name, this.#shape)
    if (key instanceof Refusal) return key
    // What a key no declaration takes holds is no part of the value.
    if (entryOf(this.#guide)?.child?.(this.#stored, key) === undefined) return null
    const held = this.#shape.descriptor(this.#stored, key)
    if (held === undefined || !held.enumerable) return null
    if (!('value' in held))
      return new Refusal({
        reason: 'unsupported',
        at: 'path',
        detail: 'an accessor property, which no reader runs',
      })
    return enter(held.value, childOf(this.#guide, this.#stored, key), this.#shape)
  }

  /** Whether the whole read gives every part of what is stored: it is asked, so that it alone says what it reads. */
  #readsAll(): boolean {
    let all = true
    const given = toLogicalValue(this.#stored, 'path', {
      guide: this.#guide,
      shape: this.#shape,
      allowNonFinite: true,
      leaves: () => {
        all = false
      },
    })
    return all && !(given instanceof Refusal)
  }

  /** The value it reads, where `guide` reads a place in the same way and the value holds nothing it does not declare. */
  storedAt(guide: Guided): Option.Option<object> {
    const mine = entryOf(this.#guide)?.of
    return mine !== undefined && mine === entryOf(guide)?.of && this.#readsAll()
      ? Option.some(this.#stored)
      : Option.none()
  }
}

export type { Reading }

/**
 * The key `owner` holds the field `name` under. A whole read gives each key as well-formed text and
 * refuses two that are one text then. Only a name with the character such text is written with can
 * stand for another key, so no other asks for the keys.
 */
const storedName = (owner: object, name: string, shape: OwnShape): string | Refusal => {
  if (!name.includes('\ufffd')) return name
  const keys = shape
    .ownKeys(owner)
    .filter(key => typeof key === 'string' && wellFormed(key) === name)
  const [key = name] = keys
  return keys.length > 1 || typeof key !== 'string'
    ? new Refusal({ reason: 'unsupported', at: 'path', detail: SAME_TEXT })
    : key
}

const isPlain = (value: object): boolean => {
  const proto: unknown = protoOf(value)
  return isArray(value) ? proto === arrayProto : proto === objectProto || proto === null
}

/** `stored` as `guide` reads it: a scalar or a set converted, a list or a record as a reading of it. */
const enter = (stored: unknown, guide: Guided, shape: OwnShape): unknown => {
  const entry = entryOf(guide)
  if (typeof stored !== 'object' || stored === null || entry === undefined)
    return read(stored, guide, shape)
  if (entry.choose !== undefined) {
    const at = entry.choose(stored, shape)
    return typeof at === 'string'
      ? new Refusal({ reason: 'unsupported', at: 'path', detail: at })
      : enter(stored, { guide: guide.guide, at }, shape)
  }
  const option = effectOption(stored, shape)
  if (option !== undefined)
    return option.read === 'some'
      ? enter(option.held, insideOption(guide), shape)
      : read(stored, guide, shape)
  const held =
    entry.child !== undefined &&
    (entry.admits === undefined ? isPlain(stored) || isTable(stored) : entry.admits(stored, shape))
  // What is no list or record of the place is refused as a whole read refuses it.
  return held ? new Reading(stored, guide, shape) : read(stored, guide, shape)
}

/** What a place of `ast` holds, as a term holds it: converted where it is a scalar or a set, else a reading of it. */
export const readBy = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  enter(stored, readGuideOf(ast), shape ?? shapeOnce())

export const isReading = (value: unknown): value is Reading => Reading.is(value)

/** `value` with nothing left to convert: what leaves a term, or an operator is given. */
export const openedWhole = (value: unknown): unknown => (isReading(value) ? value.whole() : value)

/**
 * What a write at a place of `ast` stores of a reading: the value it was made from, where the two
 * places are read alike and it holds nothing the Schema does not declare. A term sees no more than
 * is declared, so what else a record holds must not go with it to another place.
 */
export const storedOf = (value: unknown, ast: SchemaAST.AST): Option.Option<object> =>
  isReading(value) ? value.storedAt(readGuideOf(ast)) : Option.none()
