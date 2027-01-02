/**
 * A value read by its place, to every depth, and the reading a term holds of
 * one: the stored value beside the guide that reads it, a part converted when
 * the part is asked for. A write to a place read alike stores the value
 * itself where it holds only what is declared, so nothing a term did not
 * change is made again.
 */
import { Option, type SchemaAST } from 'effect'
import { readsEveryRow } from './directHeld.js'
import { misplacedRows, readRelated, type RelationRef } from './foldMade.js'
import { toLogicalValue } from './logicalDomain.js'
import {
  childOf,
  entryOf,
  insideOption,
  type Guided,
  opensOption,
  stoodAt,
} from './logicalGuide.js'
import { HOLDERS, withTextRead } from './heldText.js'
import { effectOption, HELD_LOST, readsSomeAsNothing, SOME_OF_NOTHING } from './loweredOption.js'
import type { KeyedTable } from './keyedTable.js'
import { isList, isTable, listAt } from './loweredTable.js'
import { heldOfRows, storedName } from './ownFields.js'
import { LIVE_REFUSAL } from './made.js'
import { isRefusal } from './nodeOps.js'
import { elementGuide, type Position, read, unsupported } from './readWhole.js'
import { readNumber } from './termText.js'
import { askPlaceReaders, readsAgainAs } from './keptSchemas.js'
import { isObject, keptOfMade, readsAsHeld } from './stateCopyMarks.js'
import { facts, hasOwn, isArray, setProto } from './platform.js'
import { isPlain, type OwnShape } from './plainOption.js'

/** A fresh row has a hold plan but can alias an untouched row. A reader has no plan. */
export type Destination = 'place' | 'row' | 'reader'

/** How much of what is stored its whole read gives: `part` where a key is declared by nothing. */
type Gives = 'all' | 'part' | 'refused'

const heldObject = (held: unknown): Option.Option<object> =>
  isObject(held) && !isRefusal(held) ? Option.some(held) : Option.none()

const givesBy = facts<object, (value: object, ask: () => Gives) => Gives>() // state: how much each guide's entry gives, of values that cannot change; it dies with the entry

let reading!: (value: unknown) => value is Reading // state: the brand check, set once by the class's static block

/** A stored list or record and how it is read. Made here alone, and known by its private field. */
class Reading {
  readonly #stored: object
  readonly #guide: Guided
  readonly #shape: OwnShape
  /** The Schema of the place, where `#guide` may be that of the one member of it that takes the value. */
  readonly #place: SchemaAST.AST | undefined
  /** The guide of the place, before a member of it was chosen. */
  readonly #whole: Guided
  /** The reading a `value.as` read again to make this one. */
  readonly #from: Reading | undefined
  /** What is held, where this reads what a first read gave of it and the two do not agree; 'lost' where that no longer says which part is whose. */
  readonly #held: Reading | 'lost' | undefined
  constructor(
    stored: object,
    guide: Guided,
    shape: OwnShape,
    place: SchemaAST.AST | undefined,
    whole: Guided,
    from?: Reading,
    held?: Reading | 'lost',
  ) {
    this.#held = held
    this.#from = from
    this.#place = place
    this.#whole = whole
    this.#stored = stored
    this.#guide = guide
    this.#shape = shape
  }

  static {
    reading = (value: unknown): value is Reading => isObject(value) && #stored in value
  }

  whole(): unknown {
    return read(this.#stored, this.#guide, this.#shape)
  }

  /** The list it reads, in place; none where it reads a record. */
  list(): Option.Option<ReadonlyArray<unknown> | KeyedTable> {
    return listInPlace(this.#stored)
  }

  /** Whether a term reads every part of what is stored as it is held. */
  #isAsHeld(): boolean {
    return readsAsHeld(this.#stored, HOLDERS, this.#shape)
  }

  /** Whether it reads a record; else it reads a list or a set. */
  isRecord(): boolean {
    return Option.isNone(this.list()) && this.#shape.prototypeOf(this.#stored) !== setProto
  }

  /** `stored`, rows of the list it reads, read as it reads them. */
  over(stored: object): Reading {
    return this.#of(
      stored,
      this.#from?.over(stored),
      this.#heldOf(held => {
        const kept = heldOfRows(this.#stored, stored, held.#stored)
        return kept && held.over(kept)
      }),
    )
  }

  /** `of` what is held, where that is not what it reads. */
  #heldOf(of: (held: Reading) => unknown): Reading | 'lost' | undefined {
    const held = this.#held
    if (held === undefined || held === 'lost') return held
    const part = of(held)
    return isReading(part) ? part : 'lost'
  }

  #of(stored: object, from?: Reading, held?: Reading | 'lost'): Reading {
    return new Reading(stored, this.#guide, this.#shape, this.#place, this.#whole, from, held)
  }

  /** It, made of what a first read gave, beside `held`, which reads what that one read. */
  beside(held: Reading): Reading {
    return this.#of(this.#stored, this.#from, held)
  }

  /** What it reads, read by `guide`: of what is held, which this one may not say. */
  by(guide: Guided): unknown {
    const held = this.#held === undefined || this.#held === 'lost' ? this : this.#held
    const lost = this.#held === 'lost' ? this.#held : undefined
    const other = enter(held.#stored, guide, this.#shape)
    return isReading(other) ? other.#of(other.#stored, held, lost) : other
  }

  /** `part` of what it reads; `of` gives it of another reading, and `ofHeld` of what is held. */
  #inside(
    part: unknown,
    of: (other: Reading) => unknown,
    ofHeld: (held: Reading) => unknown = of,
  ): unknown {
    const from = this.#from
    if (!isReading(part) || (from ?? this.#held) === undefined) return part
    const only = (inside: unknown): Reading | undefined => (isReading(inside) ? inside : undefined)
    const kept = this.#heldOf(ofHeld)
    return part.#of(part.#stored, from && only(of(from)), kept)
  }

  /** A row of the list it reads. */
  element(row: unknown, position?: Position): unknown {
    return this.#inside(
      enter(row, elementGuide(this.#guide, position), this.#shape),
      other => other.element(row, position),
      // The row is one of what was read: the one held stands where it does.
      held => {
        const kept = heldOfRows(this.#stored, [row], held.#stored)
        return kept && held.element(kept[0], position)
      },
    )
  }

  /**
   * Why the record it reads holds rows `relation` does not reach: under a key no Schema declares,
   * so the value read says nothing of them.
   */
  misplaced(relation: RelationRef): Option.Option<string> {
    return Option.isSome(readRelated(this.#stored, relation))
      ? Option.none()
      : misplacedRows(this.#stored, relation)
  }

  /** A value already there may keep undeclared fields, but its read can still refuse. */
  canReuse(value: unknown): boolean {
    return value === this.#stored && this.#isAsHeld() && this.#gives() !== 'refused'
  }

  row(index: number): unknown {
    const stored: unknown = this.#stored
    if (isTable(stored)) return this.element(listAt(stored, index))
    return this.field(`${index}`)
  }

  /** The length of a list, as its own property says it. */
  get #length(): (() => number) | undefined {
    const stored = this.#stored
    return isArray(stored)
      ? // cast: an array's own `length` is a number
        () => this.#shape.descriptor(stored, 'length')?.value as number
      : undefined
  }

  field(name: string): unknown {
    const key = storedName(this.#stored, name, this.#shape)
    if (isRefusal(key)) return key
    const entry = entryOf(this.#guide)
    // What a key no declaration takes holds is no part of the value.
    const child = entry?.child
    if (entry?.whole !== true && (child === undefined || child(key, this.#length) === undefined))
      return null
    const held = this.#shape.descriptor(this.#stored, key)
    if (!held?.enumerable) return null
    if (!hasOwn(held, 'value')) return unsupported('an accessor property, which no reader runs')
    return this.#inside(
      enter(held.value, childOf(this.#guide, key, this.#length), this.#shape),
      other => other.field(name),
    )
  }

  /** What the whole read gives of what is stored: it is asked, so that it alone says what it reads. */
  #gives(): Gives {
    const entry = entryOf(this.#guide)
    const ask = (): Gives => {
      if (entry !== undefined && readsEveryRow(entry, this.#stored, this.#shape)) return 'all'
      let all = true
      const given = toLogicalValue(this.#stored, 'path', {
        guide: this.#guide,
        shape: this.#shape,
        allowNonFinite: true,
        leaves: () => {
          all = false
        },
      })
      return isRefusal(given) ? 'refused' : all ? 'all' : 'part'
    }
    if (entry === undefined) return ask()
    const kept = givesBy.get(entry) ?? keptOfMade<Gives>()
    givesBy.set(entry, kept)
    return kept(this.#stored, ask)
  }

  /**
   * What it reads, for the plan of a `place` to store: none where a term reads any part of
   * it as something else than is held, or the two places read it apart. What no Schema declares
   * the plan leaves out, as of every value written there. Where a member is chosen the plan
   * may choose by less than the read did. Project undeclared keys before that choice,
   * before inserting a possible alias, and for a reader without a storage plan.
   */
  forPlace(place: SchemaAST.AST, destination: Destination): Option.Option<object> {
    const mine = this.#place
    const stored = this.#stored
    const { readTextOf, inOption, choosesMember, movesAsHeld, declaresNothing } = askPlaceReaders()
    // A set goes as the list a term reads of it where nothing says that it is one.
    if (this.#shape.prototypeOf(stored) === setProto && declaresNothing(inOption(place)))
      return Option.none()
    if (mine === undefined) {
      const { guide, at } = this.#whole
      if (this.#held === undefined) {
        const again = readsAgainAs.get(guide)
        if (again === undefined || !again(at, place)) return Option.none()
      }
      const alike = this.#from === undefined || this.#from.#holdsAlike(place)
      const held = this.#held ?? this
      if (alike && held !== 'lost') return held.#narrowed()
      // The value read says of a `Some` of nothing that there is none.
      const given =
        held === 'lost'
          ? unsupported(HELD_LOST)
          : Option.exists(held.#narrowed(), readsSomeAsNothing)
            ? unsupported(SOME_OF_NOTHING)
            : this.whole()
      return isObject(given) ? Option.some(given) : Option.none()
    }
    const target = inOption(place)
    if (readTextOf(mine) !== readTextOf(target))
      return (destination !== 'reader' || declaresNothing(target)) && this.#holdsAlike(place)
        ? this.#narrowed()
        : Option.none()
    const entry = entryOf(this.#guide)
    // Where neither Schema says how a part is held, no plan holds it again: only its text is made well formed.
    if (entry?.whole === true && entry.of === mine) {
      return heldObject(withTextRead(stored, this.#shape))
    }
    if (
      this.#isAsHeld() &&
      ((destination === 'place' && !choosesMember(mine)) || this.#gives() === 'all')
    )
      return Option.some(stored)
    // What a term reads does not say which way a part held nothing, or that a list no Schema describes
    // was a set. Of places that hold alike each part stays as it is held, but for text and zeros.
    return movesAsHeld(mine, place) ? this.#narrowed() : Option.none()
  }

  /** What is stored, each part as it is held but for text, zeros and what its place does not declare. */
  #narrowed(): Option.Option<object> {
    if (this.#gives() === 'refused') return Option.none()
    const stored = this.#stored
    const held = withTextRead(stored, this.#shape, readNumber, this.#guide)
    return heldObject(held)
  }

  /** Whether its place holds each part a place of `place` declares as that one does. */
  #holdsAlike(place: SchemaAST.AST): boolean {
    const mine = this.#place
    return mine === undefined
      ? this.#from !== undefined && this.#from.#holdsAlike(place)
      : askPlaceReaders().partsMoveAsHeld(mine, place)
  }

  /** The value it reads, where `guide` reads a place in the same way and the value holds nothing it does not declare. */
  storedAt(guide: Guided): Option.Option<object> {
    const mine = entryOf(this.#guide)?.of
    return mine !== undefined && mine === entryOf(guide)?.of && this.#gives() === 'all'
      ? Option.some(this.#stored)
      : Option.none()
  }
}

export type { Reading }

/** `stored` as `guide` reads it: a scalar or a set converted, a list or a record as a reading of it. */
export const enter = (stored: unknown, guide: Guided, shape: OwnShape): unknown => {
  // Choosing a representation can still inspect a caller's prototype after the path walk.
  try {
    return enterPlace(stored, guide, shape)
  } catch {
    return unsupported('a value whose reading throws')
  }
}

const enterPlace = (
  stored: unknown,
  guide: Guided,
  shape: OwnShape,
  place = entryOf(guide)?.of,
  whole = guide,
): unknown => {
  const entry = entryOf(guide)
  if (isRefusal(stored)) return unsupported(LIVE_REFUSAL)
  if (!isObject(stored) || entry === undefined) return read(stored, guide, shape)
  if (entry.choose !== undefined) {
    const at = entry.choose(stored, shape)
    return typeof at === 'string'
      ? unsupported(at)
      : enterPlace(stored, stoodAt(guide, at), shape, place, whole)
  }
  const option = effectOption(stored, shape)
  if (option !== undefined && entry.whole !== true)
    return option.read === 'some' && opensOption(guide)
      ? enterPlace(option.held, insideOption(guide), shape)
      : read(stored, guide, shape)
  // A set is a list to a term. It is kept, since the list alone says neither that it was one nor which absence an element was.
  const held =
    shape.prototypeOf(stored) === setProto
      ? entry.each !== undefined
      : (entry.child !== undefined ||
          // What no Schema describes is stored as it is where it is passed on, and which it was is kept.
          entry.whole === true) &&
        (entry.admits === undefined
          ? isPlain(stored, shape) || isTable(stored) || option !== undefined
          : entry.admits(stored, shape))
  // What is no list or record of the place is refused as a whole read refuses it.
  return held ? new Reading(stored, guide, shape, place, whole) : read(stored, guide, shape)
}

export const isReading = (value: unknown): value is Reading => reading(value)

const listInPlace = (stored: unknown): Option.Option<ReadonlyArray<unknown> | KeyedTable> =>
  isList(stored) ? Option.some(stored) : Option.none()

/** A set has no stored list, even when a choice passes its reading on. */
export const storedRows = (source: unknown): Option.Option<ReadonlyArray<unknown> | KeyedTable> =>
  isReading(source) ? source.list() : listInPlace(source)
