/**
 * The guide the one conversion (`logicalWalk.ts`) follows, of a guide written
 * as data (`PlaceGuide`): on a page, and where a term reads a value again.
 * It imports nothing of Effect: a page and the process each hand it their own
 * reader. An alternative of a union is chosen by the rule `placeGuide.ts` chooses
 * by (`placeChoice.ts`).
 */
import {
  type Alternative,
  type Guide,
  type GuideEntry,
  type Guided,
  type GuideRef,
  isPlace,
  type PlacedBy,
  type PlaceEntry,
  type PlaceRef,
  readApart,
} from './logicalGuide.js'
import { EITHER_OPTION } from './logicalWalk.js'
import { unorderedList } from './loweredTable.js'
import { effectOption } from './loweredOption.js'
import { canonicalizeSet, MEMBERS_APART } from './nodeOrder.js'
import {
  type ChoiceReads,
  chooserOf,
  NO_ALTERNATIVE,
  type Once,
  onlyDeclared,
} from './placeChoice.js'
import { directShape, type OwnShape } from './plainOption.js'
import { append, every, facts, find, hasOwn, isArray, map, some } from './platform.js'
import { matchesTag } from './portable.js'
import { admitsBy, admitsIndexed, type TestAsData } from './valueAdmits.js'

type Test = ((value: unknown) => boolean) | TestAsData

type Entry = PlaceEntry<Test>
type RecordEntry = Extract<Entry, { readonly _tag: 'Record' }>

type OptionEntry = Extract<Entry, { readonly _tag: 'Option' }>

/** Why an Option read once already is not read again where one is declared that holds any value. */
const OPENED_OR_WHOLE =
  'an Effect Option read once already, where its Schema declares one that holds any value: it may be the Option or what the Option held; read it through one Schema'

/** Two index signatures admit a key and read it apart. */
const OVERLAPS = 'overlaps'
/** `list` as the read of a set gives it: itself where it is that already. */
const inOrder = (list: object): object | string => {
  if (!isArray(list)) return 'it is a record, where its Schema declares a set'
  let apart = false
  const members = canonicalizeSet(list, () => {
    apart = true
  })
  if (apart) return MEMBERS_APART
  return !unorderedList(members) &&
    members.length === list.length &&
    every(members, (each, at) => each === list[at])
    ? list
    : members
}

/** What stands at `index` of a list of `length`. */
const listRef = (
  { elements, rest, after }: Extract<Entry, { readonly _tag: 'List' }>,
  length: number,
  index: number,
): PlaceRef | undefined => {
  // A record that stands where a list is declared has keys that are no position.
  if (!(index >= 0)) return undefined
  if (index < elements.length) return elements[index]
  const fromEnd = index - (length - after.length)
  return fromEnd >= 0 ? after[fromEnd] : (rest ?? undefined)
}

/** A value of a page is asked anew: no copy of it is made that an answer could be kept by. */
const asked: Once = (_, __, ask) => ask()

/**
 * The guides `reads` follows, each made once. A guide written for values that were read once
 * already (`guideOnce.ts`) reads one `again`, where what an Option holds may stand in its place, or
 * reads one `stillHeld`, as it was before that read.
 */
export const guideReader = (reads: ChoiceReads, of?: 'again' | 'stillHeld') => {
  const again = of === 'again'
  const chooser = /* @__PURE__ */ chooserOf(reads)
  const made = facts<object, Guide>() // state: the entries of each guide, made once; they die with it
  /** Whether the check asked last left something unasked of the value it took. */
  let unasked = false
  const admits = /* @__PURE__ */ admitsBy<Test>(
    reads.optionOf,
    () => {
      unasked = true
    },
    of === 'stillHeld',
  )

  /** What a record holds under `key`; undefined for a key it does not declare, and `APART` for one two signatures read apart. */
  const keyRef = (entry: RecordEntry, key: string): PlaceRef | typeof OVERLAPS | undefined => {
    const field = find(entry.fields, each => each[0] === key)
    if (field !== undefined) return field[1]
    let found: PlaceRef | undefined
    for (let at = 0; at < entry.rest.length; at++) {
      const check = entry.rest[at]![0]
      const ref = entry.rest[at]![1]
      if (check !== null && !admits(check, key)) continue
      if (found !== undefined && found !== ref) return OVERLAPS
      found = ref
    }
    return found
  }

  const guideOf = (placed: PlacedBy<Test>['guide']): Guide => {
    const known = made.get(placed)
    if (known !== undefined) return known
    /** What the Schema says nothing of. */
    const ANY = placed.length
    /** A key two index signatures read apart. */
    const OVERLAP = placed.length + 1
    const at = (ref: PlaceRef | null | undefined): GuideRef =>
      ref === null || ref === undefined
        ? null
        : ref === 'any'
          ? ANY
          : isPlace(placed[ref], 'Scalar')
            ? null
            : ref

    const entryFor = (entry: Entry): GuideEntry => {
      switch (entry._tag) {
        case 'Scalar':
          return {}
        case 'Refused':
          return { choose: () => entry.detail, loses: entry.loses === true }
        case 'Option':
          return { option: at(entry.inner) }
        case 'Set':
          return { each: at(entry.each) }
        case 'Members':
          return of === 'stillHeld'
            ? { each: at(entry.each) }
            : { each: at(entry.each), finish: inOrder }
        case 'List':
          return {
            // What a row of a keyed list is, whatever its position.
            each: at(entry.rest),
            child: (key, length) =>
              typeof key === 'symbol'
                ? undefined
                : at(listRef(entry, length === undefined ? Infinity : length(), +key)),
          }
        case 'Record': {
          const { admits: check } = entry
          const names = map(entry.fields, field => field[0])
          const read: GuideEntry = {
            closedNames: check === undefined && entry.rest.length === 0 ? names : undefined,
            child: key => {
              // A record that declares a symbol has no guide as data (`SYMBOLS`).
              if (typeof key === 'symbol') return undefined
              const ref = keyRef(entry, key)
              return ref === undefined ? undefined : ref === OVERLAPS ? OVERLAP : at(ref)
            },
            finish: onlyDeclared(
              names,
              key => typeof key === 'string' && keyRef(entry, key) !== undefined,
            ),
          }
          return check === undefined ? read : { ...read, admits: value => admits(check, value) }
        }
        case 'Choice': {
          const { by } = entry
          if (by._tag === 'Test') {
            const cases = map(by.cases, (each, position): Alternative => ({
              at: at(each[1]),
              name: by.names?.[position],
              accepts: (key, value, shape) => {
                let check = each[0]
                unasked = false
                if (check._tag === 'Tested') {
                  const test = check.test
                  if (typeof test === 'function' || !test.all || typeof key !== 'string')
                    return false
                  if (!admitsIndexed(test.keys, key, { [key]: value }, admits, shape)) return false
                  check = test.of
                }
                if (check._tag !== 'Struct') return false
                const field = find(check.fields, field => field.name === key)
                return (field === undefined || admits(field.check, value, shape)) && !unasked
              },
              takes: (value, _once, shape) => {
                unasked = false
                return admits(each[0], value, shape) && (unasked ? 'unsure' : true)
              },
            }))
            return { cases, choose: (value, shape) => choose(cases, value, shape, asked) }
          }
          const held = (value: object, shape: OwnShape): unknown => {
            const tag = shape.descriptor(value, by.tag)
            return tag !== undefined && hasOwn(tag, 'value') ? tag.value : undefined
          }
          return {
            cases: map(by.cases, (each): Alternative => ({
              at: at(each[1]),
              takes: (value, _once, shape = directShape) => matchesTag(each[0], held(value, shape)),
            })),
            choose: (value, shape) => {
              const tag = held(value, shape)
              const taken = find(by.cases, each => matchesTag(each[0], tag))
              return taken === undefined ? NO_ALTERNATIVE : at(taken[1])
            },
          }
        }
      }
    }
    const guide: Array<GuideEntry> = []
    const choose = chooser(guide, of === 'stillHeld')
    /** Where an Option still whole is opened, to every depth, for the Option declared at `each`. */
    const wholeAt = (each: number): number => placed.length + 2 + each
    /** Whether what stands at `ref` may be an Option no Schema declares. */
    const maySayNothing = (ref: PlaceRef): boolean => {
      if (ref === 'any') return true
      const entry = placed[ref]
      if (entry === undefined || entry._tag !== 'Choice') return false
      const cases: ReadonlyArray<readonly [unknown, PlaceRef]> = entry.by.cases
      return some(cases, each => maySayNothing(each[1]))
    }
    /** The Option itself, or what it holds: one that may be either, as a page's plain data may, is refused. */
    const eitherOf = (each: number, { inner: held }: OptionEntry): GuideEntry => {
      const inner = at(held)
      const undecided = maySayNothing(held)
      return {
        cases: [
          {
            at: wholeAt(each),
            takes: (value, _once, shape) => effectOption(value, shape) !== undefined,
          },
          { at: inner, takes: (value, _once, shape) => effectOption(value, shape) === undefined },
        ],
        choose: (value, shape) =>
          effectOption(value, shape) !== undefined
            ? undecided
              ? OPENED_OR_WHOLE
              : wholeAt(each)
            : reads.optionOf(value, shape) === undefined
              ? inner
              : EITHER_OPTION,
      }
    }
    for (let each = 0; each < placed.length; each++) {
      const entry = placed[each]!
      append(guide, again && isPlace(entry, 'Option') ? eitherOf(each, entry) : entryFor(entry))
    }
    append(guide, { whole: true })
    append(guide, { choose: () => readApart(), loses: true })
    if (again) for (let each = 0; each < placed.length; each++) append(guide, { option: each })
    made.set(placed, guide)
    return guide
  }

  /** What the walk follows for a value at the place `placed` names. */
  return ({ guide, at }: PlacedBy<Test> | PlacedBy<TestAsData>): Guided => {
    const followed = guideOf(guide)
    return {
      guide: followed,
      at: at === 'any' ? guide.length : isPlace(guide[at], 'Scalar') ? null : at,
      opens: of === 'stillHeld',
    }
  }
}
