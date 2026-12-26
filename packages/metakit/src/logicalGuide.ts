/**
 * Where a page's value holds an Option in its plain form, for a read that
 * carries no Schema of its own but lands inside a place that has one. A plain
 * `{ _tag: 'Some', value }` is data unless its place declares an Option, and
 * the value alone does not say which. `passes/logicalGuide.ts` writes the
 * guide while it compiles; this leaf reads it and imports nothing of Effect.
 */
import { isArray, matches } from './platform.js'
import type { OwnShape } from './plainOption.js'
import { matchesTag } from './portable.js'

/**
 * What a guide says of one value: the entry that describes it, `null` where
 * no Option is declared at it or inside it, or `'undecided'` where the Schema
 * does not settle it (two alternatives with no tag that disagree, a key only
 * a check chooses).
 */
export type GuideRef = number | 'undecided' | null

/** One place of a Schema. A place that holds itself refers back to its own entry. */
export interface GuideEntry {
  /** Set where the place declares an Option: what the Option holds. */
  readonly option?: GuideRef
  /** A record's variants by the field that tells them apart, each read by its own entry. */
  readonly variants?: {
    readonly tag: string
    readonly cases: ReadonlyArray<readonly [unknown, GuideRef]>
  }
  readonly fields?: ReadonlyArray<readonly [string, GuideRef]>
  /** Every key `fields` does not name. */
  readonly rest?: GuideRef
  /** A tuple's leading elements, by index. */
  readonly elements?: ReadonlyArray<GuideRef>
  /** Every other element of a list, and each member of a set. */
  readonly each?: GuideRef
  /**
   * The rest is said by functions, so only where the guide was made
   * (`placeGuide.ts`): no page is given one.
   *
   * What `owner` holds at `key`, in place of the fields above; undefined for a key it does not declare.
   */
  readonly child?: (owner: object, key: string) => GuideRef | undefined
  /** The alternative a value is, or why it is none; asked of what the read sees through `shape`. */
  readonly choose?: (value: object, shape: OwnShape) => number | string | null
  /** The record or list its converted parts make, or why they make none. */
  readonly finish?: (made: object) => object | string
  /** The Schema's node this reads: two entries of one node read alike, in whichever guide. */
  readonly of?: object
  /** Set where the place holds instances of a class, read as the record of its fields: whether a value is one, by the class's own check. */
  readonly admits?: (value: object, shape: OwnShape) => boolean
}

export type Guide = ReadonlyArray<GuideEntry>

/** The guide of one value: a whole guide, and where in it the value stands. */
export interface Guided {
  readonly guide: Guide
  readonly at: GuideRef
}

const INDEX = /^(0|[1-9]\d*)$/

/** The entry `at` names; none where it names none, or what it names is undecided. */
export const entryOf = ({ guide, at }: Guided): GuideEntry | undefined =>
  typeof at === 'number' ? guide[at] : undefined

const at = (from: Guided, ref: GuideRef | undefined): Guided => ({
  guide: from.guide,
  at: ref ?? null,
})

/** What an Option holds; a value inside an undecided place is undecided too. */
export const insideOption = (from: Guided): Guided =>
  from.at === 'undecided' ? from : at(from, entryOf(from)?.option)

/** A member of a set, or an element of a held list. */
export const eachOf = (from: Guided): Guided =>
  from.at === 'undecided' ? from : at(from, entryOf(from)?.each)

/** The variant a record is, by the tag it holds: undecided for a tag no variant declares. */
export const variantOf = (from: Guided, tagAt: (tag: string) => unknown): Guided => {
  const variants = entryOf(from)?.variants
  if (variants === undefined) return from
  const tag = tagAt(variants.tag)
  for (let i = 0; i < variants.cases.length; i++) {
    const one = variants.cases[i]!
    if (matchesTag(one[0], tag)) return at(from, one[1])
  }
  return at(from, 'undecided')
}

/** What `owner` holds at `key`. */
export const childOf = (from: Guided, owner: object, key: string): Guided => {
  if (from.at === 'undecided') return from
  const entry = entryOf(from)
  if (entry === undefined) return at(from, null)
  if (entry.child !== undefined) return at(from, entry.child(owner, key))
  if (isArray(owner)) {
    if (!matches(INDEX, key)) return at(from, null)
    const ref = entry.elements?.[+key]
    return at(from, ref === undefined ? entry.each : ref)
  }
  const fields = entry.fields ?? []
  for (let i = 0; i < fields.length; i++) if (fields[i]![0] === key) return at(from, fields[i]![1])
  return at(from, entry.rest)
}
