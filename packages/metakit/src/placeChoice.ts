/**
 * Which alternative of a union a value is, for every reader: of the members
 * that take it, the ones that keep most of it, where they read it alike. It
 * reads the entries a guide is followed by (`GuideEntry`), whether they were
 * made of a Schema (`placeGuide.ts`) or of a guide written as data
 * (`placeGuideRead.ts`), and imports nothing of Effect. What takes a value is
 * each maker's to say: Effect's checks in the process, a check as data on a page.
 */
import { setMembers } from './effectValue.js'
import { type Alternative, type GuideEntry, type GuideRef, readApart } from './logicalGuide.js'
import { EITHER_OPTION, type LogicalIngressOptions } from './logicalWalk.js'
import { effectOption } from './loweredOption.js'
import { isTable, tableRows } from './loweredTable.js'
import {
  append,
  facts,
  filter,
  find,
  hasOwn,
  isArray,
  isPlainObject,
  ownKeys,
  put,
  some,
} from './platform.js'
import type { OptionRead, OwnShape } from './plainOption.js'
import { isRelationSlot } from './relationSlots.js'
import { supplemental } from './unionProjection.js'

export const NO_ALTERNATIVE = 'no alternative of the union takes it'

/** What a page and the process each do with a value in their own way. */
export interface ChoiceReads {
  readonly toLogicalValue: (value: unknown, at: string, options: LogicalIngressOptions) => unknown
  readonly isRefusal: (value: unknown) => boolean
  /** Equality of two values of the logical domain. */
  readonly same: (left: unknown, right: unknown) => boolean
  /** An Option in the forms the caller's values hold one in: a page may hold plain data. */
  readonly optionOf: (value: unknown, shape?: OwnShape) => OptionRead | undefined
}

/** `ask`'s answer to the question `about` of one part of a value, which a caller may keep for a read. */
export type Once = <A>(about: object, part: object, ask: () => A) => A

/**
 * How well a member describes a value, the better the greater: not at all;
 * with part of it left out; all of it, saying nothing of what some is; fully.
 */
type Level = 0 | 1 | 2 | 3
const NOT = 0
const LOSES = 1
const OPEN = 2
const FULLY = 3

interface Description {
  readonly as: Level
  /** Whether a plain record was read as the Option its place declares: where another alternative takes it as data, no one can say. */
  readonly plain: boolean
  /** Whether a list was taken as the members of a set, in whose place it may be read as another list. */
  readonly ordered: boolean
}

const only = (as: Level): Description => ({ as, plain: false, ordered: false })
const DESCRIBED: readonly [Description, Description, Description, Description] = [
  only(NOT),
  only(LOSES),
  only(OPEN),
  only(FULLY),
]

const joined = (as: Level, one: Description, other: Description): Description =>
  one.plain || one.ordered || other.plain || other.ordered
    ? { as, plain: one.plain || other.plain, ordered: one.ordered || other.ordered }
    : DESCRIBED[as]

const better = (one: Description, other: Description): Description =>
  joined(other.as > one.as ? other.as : one.as, one, other)

/** The least any part is described: what holds nothing is described fully. */
const least = <A>(
  parts: ArrayLike<A>,
  of: (part: A, index: number) => Description,
): Description => {
  let all = DESCRIBED[FULLY]
  for (let index = 0; index < parts.length; index++) {
    const one = of(parts[index]!, index)
    all = joined(one.as < all.as ? one.as : all.as, all, one)
  }
  return all
}

/** The rows of a list, as an array or as the table a keyed one is held in. */
const listed = (value: object): ReadonlyArray<unknown> | undefined =>
  isArray(value) ? value : isTable(value) ? tableRows(value) : undefined

/** What stands at a place that holds the members of a set, held as one or as the list it was read as. */
const membersOf = (entry: GuideEntry, value: object): ArrayLike<unknown> | undefined =>
  entry.finish === undefined ? setMembers(value) : isArray(value) ? value : undefined

const reads = facts<GuideEntry, object>() // state: the question what a value reads as by each entry, apart from how well it describes it; it dies with the entry
const readsBy = (entry: GuideEntry): object => {
  const known = reads.get(entry) ?? {}
  reads.set(entry, known)
  return known
}

interface Taking {
  readonly by: Alternative
  readonly how: Description
  readonly shown: object
}

/** The choice a reader of `guide` makes. */
export const chooserOf =
  ({ toLogicalValue, isRefusal, same, optionOf }: ChoiceReads) =>
  (guide: Array<GuideEntry>, opens = false) => {
    const projections = facts<Alternative, number>()

    // A projection is shared by all rows of one member. Only its present keys
    // may borrow a declaration. The member alone supplies missing fields.
    const projected = (
      cases: ReadonlyArray<Alternative>,
      { by, shown }: Taking,
      shape: OwnShape,
    ): GuideRef | string => {
      const base = typeof by.at === 'number' ? guide[by.at] : undefined
      if (base?.child === undefined || base.finish === undefined) return by.at
      const { child, finish } = base
      const keys = shape.ownKeys(shown)
      let added = false
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!
        if (child(key) !== undefined) continue
        const ref = supplemental(guide, cases, key, {
          value: shape.descriptor(shown, key)?.value,
          shape,
        })
        if (ref === undefined) continue
        if (ref === 'undecided')
          return readApart(cases.length === 2 ? [cases[0]!.name, cases[1]!.name] : undefined)
        added = true
      }
      if (!added) return by.at
      const known = projections.get(by)
      if (known !== undefined) return known
      const index = guide.length
      const supplied = (key: string | symbol) => supplemental(guide, cases, key)
      append(guide, {
        child: key => {
          const own = child(key)
          return own === undefined ? supplied(key) : own
        },
        finish: record => finish(record, key => supplied(key) !== undefined),
        admits: base.admits,
      } satisfies GuideEntry)
      projections.set(by, index)
      return index
    }
    /** How well the place `at` describes `value`, which a check of the member it is in has taken. */
    const describes = (at: GuideRef, value: unknown, once: Once, shape: OwnShape): Description => {
      // A number or a text is no Option, and a check may not have asked: of a set it does not.
      if (at === null && !opens && effectOption(value, shape) !== undefined) return DESCRIBED[NOT]
      const entry = typeof at === 'number' ? guide[at] : undefined
      return entry === undefined || typeof value !== 'object' || value === null
        ? DESCRIBED[FULLY]
        : once(entry, value, () => describing(entry, value, once, shape))
    }

    const describing = (
      entry: GuideEntry,
      value: object,
      once: Once,
      shape: OwnShape,
    ): Description => {
      const { cases, option, child, each } = entry
      if (cases !== undefined) {
        let found = DESCRIBED[NOT]
        for (let at = 0; at < cases.length; at++) {
          const one = cases[at]!
          if (one.takes(value, once, shape) !== false)
            found = better(found, describes(one.at, value, once, shape))
        }
        return found
      }
      if (option !== undefined) {
        const held = optionOf(value, shape)
        if (held === undefined || held.read === 'accessor') return DESCRIBED[NOT]
        const inside =
          held.read === 'none' ? DESCRIBED[FULLY] : describes(option, held.held, once, shape)
        return effectOption(value, shape) === undefined ? { ...inside, plain: true } : inside
      }
      if (child !== undefined && each !== undefined) {
        const items = listed(value)
        if (items === undefined) return DESCRIBED[NOT]
        return least(items, (item, index) => {
          const at = child(`${index}`, () => items.length)
          return at === undefined ? DESCRIBED[NOT] : describes(at, item, once, shape)
        })
      }
      if (child !== undefined) {
        // A set or a list has no fields, whatever a check of the fields says of it.
        if (entry.admits === undefined && !isPlainObject(value)) return DESCRIBED[NOT]
        return least(shape.ownKeys(value), name => {
          // A relation's rows are no field of the record.
          if (typeof name === 'symbol' && isRelationSlot(name)) return DESCRIBED[FULLY]
          const at = child(name)
          return at === undefined
            ? DESCRIBED[LOSES]
            : describes(at, shape.descriptor(value, name)?.value, once, shape)
        })
      }
      if (each !== undefined) {
        const members = membersOf(entry, value)
        if (members === undefined) return DESCRIBED[NOT]
        const how = least(members, item => describes(each, item, once, shape))
        return entry.finish !== undefined && members.length > 1 ? { ...how, ordered: true } : how
      }
      return DESCRIBED[entry.loses === true ? LOSES : entry.whole === true ? OPEN : FULLY]
    }

    /**
     * The one of `cases` that takes `value`, or why there is none. One whose check
     * leaves something unasked may not take it at all, so it wins over no other. `seenBy` gives the
     * value as a member is shown it, where a caller shows each its own copy; undefined where it has none.
     */
    return (
      cases: ReadonlyArray<Alternative>,
      value: object,
      shape: OwnShape,
      once: Once,
      tagged = false,
      seenBy: (by: Alternative) => object | undefined = () => value,
    ): GuideRef | string => {
      const taking: Array<Taking> = []
      let best: Level = NOT
      for (let at = 0; at < cases.length; at++) {
        const by = cases[at]!
        const shown = seenBy(by)
        if (shown === undefined) continue
        const takes = by.takes(shown, once, shape)
        const how = takes === false ? DESCRIBED[NOT] : describes(by.at, shown, once, shape)
        if (how.as === NOT) continue
        append(taking, { by, how, shown })
        if (takes === true && how.as > best) best = how.as
      }
      const near = ({ how }: Taking) => how.as >= best
      const first = find(taking, near)
      if (first === undefined) return NO_ALTERNATIVE
      const either = some(taking, each => near(each) && each.how.plain)
      // An alternative of any value, or one of a list, may be the one meant of a list a set would put in order.
      const ordered = some(taking, ({ how }) => how.ordered)
      const others = filter(
        taking,
        each => each !== first && (either || (ordered ? each.how.as !== LOSES : near(each))),
      )
      const chosen = () =>
        !tagged && first.how.as === LOSES ? projected(cases, first, shape) : first.by.at
      if (others.length === 0) return chosen()
      const readBy = ({ by: { at }, shown }: Taking): unknown => {
        const read = () =>
          toLogicalValue(shown, 'path', {
            guide: { guide, at, opens },
            shape,
            allowNonFinite: true,
          })
        const entry = typeof at === 'number' ? guide[at] : undefined
        return entry === undefined ? read() : once(readsBy(entry), shown, read)
      }
      const read = readBy(first)
      const other = isRefusal(read)
        ? others[0]
        : find(others, each => {
            const also = readBy(each)
            return isRefusal(also) || !same(read, also)
          })
      if (other === undefined) return chosen()
      return either ? EITHER_OPTION : readApart([first.by.name, other.by.name])
    }
  }

/** A record as its Schema declares it: each of `names`, null where it holds nothing, and no key it does not know. */
export const onlyDeclared =
  (
    names: ReadonlyArray<string | symbol>,
    knows: (key: string | symbol) => boolean,
  ): NonNullable<GuideEntry['finish']> =>
  (record, supplied) => {
    if (isArray(record)) return 'it is a list, where its Schema declares a record'
    const held = ownKeys(record)
    const kept = filter(
      held,
      key => typeof key === 'symbol' || knows(key) || (supplied !== undefined && supplied(key)),
    )
    const missing = filter(names, name => !hasOwn(record, name))
    if (kept.length === held.length && missing.length === 0) return record
    const out: Record<PropertyKey, unknown> = {}
    for (let at = 0; at < kept.length; at++)
      put(out, kept[at]!, (record as Readonly<Record<PropertyKey, unknown>>)[kept[at]!])
    for (let at = 0; at < missing.length; at++) put(out, missing[at]!, null)
    return out
  }
