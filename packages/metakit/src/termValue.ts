/**
 * A value as a term holds it: read of a place (`placeReading.ts`), or made by an operator of parts
 * that may be readings. What an operator or the way out of a term is given of it (`openedWhole`), and
 * what a write is (`givenTo`): a part nothing changed goes back as it stood.
 */
import { Option, type SchemaAST } from 'effect'
import { askPlaceReaders } from './keptSchemas.js'
import { effectOption } from './loweredOption.js'
import { isRefusal } from './nodeOps.js'
import { type LeavesOut, ownField, without } from './ownFields.js'
import { isReading, type Destination, type Reading } from './placeReading.js'
import { directShape } from './plainOption.js'
import { hasOwn, map, some } from './platform.js'
import { isObject } from './stateCopyMarks.js'

let isMade!: (value: unknown) => value is Made // state: the brand check, set once by the class's static block

/**
 * A record or a list an operator makes of its operands, some of them readings: `make` makes it, of
 * whatever stands for each. A write stores a field that did not change as it stood, and any other reader is
 * given the record `make` makes of the values read.
 */
class Made {
  /** The fields of a record; none for a list, whose parts are its items. */
  readonly #names: ReadonlyArray<string> | undefined
  readonly #parts: ReadonlyArray<unknown>
  readonly #make: (parts: ReadonlyArray<unknown>) => unknown
  readonly #leaves: LeavesOut | undefined
  constructor(
    names: ReadonlyArray<string> | undefined,
    parts: ReadonlyArray<unknown>,
    make: (parts: ReadonlyArray<unknown>) => unknown,
    leaves: LeavesOut | undefined,
  ) {
    this.#names = names
    this.#parts = parts
    this.#make = make
    this.#leaves = leaves
  }

  static {
    isMade = (value: unknown): value is Made => isObject(value) && #make in value
  }

  whole(): unknown {
    return this.#make(map(this.#parts, openedWhole))
  }

  /** The items of the list it makes, each kept as a reading where it is one; none where it makes a record. */
  items(): ReadonlyArray<unknown> | undefined {
    return this.#names === undefined ? this.#parts : undefined
  }

  /** What the record holds under `name`: the part itself, kept as a reading where it is one. */
  field(name: string): unknown {
    // Of two fields of one name the last is the record's.
    const names = this.#names ?? []
    for (let at = names.length - 1; at >= 0; at--) if (names[at] === name) return this.#parts[at]
    return ownField(this.whole(), name)
  }

  given(
    place: Option.Option<SchemaAST.AST>,
    before: unknown,
    destination: Exclude<Destination, 'row'>,
  ): unknown {
    const names = this.#names
    if (names === undefined) {
      const count = this.#parts.length
      return this.#make(
        map(this.#parts, (part, index) =>
          givenTo(
            part,
            Option.flatMap(place, ast => askPlaceReaders().itemPlace(ast, count, index)),
            undefined,
            destination,
          ),
        ),
      )
    }
    const stood = effectOption(before)
    const held = stood === undefined ? before : stood.read === 'some' ? stood.held : undefined
    const record = this.#make(
      map(this.#parts, (part, index) => {
        const name = names[index]!
        const field = Option.isNone(place) ? place : askPlaceReaders().fieldPlace(place, name)
        const own = isObject(held) ? directShape.descriptor(held, name) : undefined
        return givenTo(part, field, own?.value, destination)
      }),
    )
    return this.#leaves === undefined || !isObject(record) || isRefusal(record)
      ? record
      : without(record, this.#leaves(place))
  }
}

/** Whether `value` is what a write takes apart, and any other reader is given opened (`openedWhole`). */
export const isUnopened = (value: unknown): value is Reading | Made =>
  isReading(value) || isMade(value)

/** The record `make` makes of `parts`, the fields `names`, or the list of them where there are no names, with each reading among them kept, and what it `leaves` out of a place. */
export const madeOf = (
  names: ReadonlyArray<string> | undefined,
  parts: ReadonlyArray<unknown>,
  make: (parts: ReadonlyArray<unknown>) => unknown,
  leaves?: LeavesOut,
): unknown =>
  // A refused part refuses the record where it is made: kept, it would be found only by the write.
  some(parts, isRefusal) || (leaves === undefined && !some(parts, isUnopened))
    ? make(parts)
    : new Made(names, parts, make, leaves)

/** A field of a record a term holds, read or made by an operator; none where the value is neither. */
export const fieldOfHeld = (record: unknown, name: string): Option.Option<unknown> =>
  (isReading(record) && record.isRecord()) || (isMade(record) && record.items() === undefined)
    ? Option.some(record.field(name))
    : Option.none()

/** The items of a list a term made, some of them readings; none for any other value. */
export const itemsMade = (value: unknown): ReadonlyArray<unknown> | undefined =>
  isMade(value) ? value.items() : undefined

/** `value` with nothing left to convert: what leaves a term, or an operator is given. */
export const openedWhole = (value: unknown): unknown => (isUnopened(value) ? value.whole() : value)

/**
 * What a write at a place of `place` is given of `value`, where `before` stood: a value that goes
 * back to where it stood, as it stood; one read as the place reads, as it is held; else its reading.
 */
export const givenTo = (
  value: unknown,
  place: Option.Option<SchemaAST.AST>,
  before: unknown,
  destination: Destination = 'place',
): unknown => {
  if (isMade(value))
    return value.given(place, before, destination === 'row' ? 'place' : destination)
  if (!isReading(value)) return value
  if (value.canReuse(before)) return before
  const inner = effectOption(before)
  if (inner?.read === 'some' && value.canReuse(inner.held)) return inner.held
  if (Option.isNone(place)) return value.whole()
  return Option.getOrElse(value.forPlace(place.value, destination), () => value.whole())
}
