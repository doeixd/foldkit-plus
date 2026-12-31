/**
 * Where a page's value holds an Option in its plain form, for a read that
 * carries no Schema of its own but lands inside a place that has one. A plain
 * `{ _tag: 'Some', value }` is data unless its place declares an Option, and
 * the value alone does not say which. `passes/logicalGuide.ts` writes the
 * guide while it compiles; this leaf reads it and imports nothing of Effect.
 */
import type { SchemaAST } from 'effect'
import { matches, some } from './platform.js'
import type { OwnShape } from './plainOption.js'
import { matchesTag } from './portable.js'
import type { CheckOf } from './valueCheck.js'

/**
 * What a guide says of one value: the entry that describes it, `null` where
 * no Option is declared at it or inside it, or `'undecided'` where the Schema
 * does not settle it (two alternatives with no tag that disagree, a key only
 * a check chooses).
 */
export type GuideRef = number | 'undecided' | null

/** A suspension can keep manufacturing fresh Schema nodes. */
export const GUIDE_DEPTH = 200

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
  readonly child?: (key: string | symbol, length?: () => number) => GuideRef | undefined
  /** The complete domain of child on a closed record, as used by finish. */
  readonly closedNames?: ReadonlyArray<string> | undefined
  /** The alternative a value is, or why it is none; asked of what the read sees through `shape`. */
  readonly choose?: (value: object, shape: OwnShape) => number | string | null
  /** The members a choice is made among, by the one rule every reader chooses by (`placeChoice.ts`). */
  readonly cases?: ReadonlyArray<Alternative>
  /** The record or list its converted parts make, or why they make none. */
  readonly finish?: (made: object, supplied?: (key: string | symbol) => boolean) => object | string
  /** The Schema's node this reads: two entries of one node read alike, in whichever guide. */
  readonly of?: SchemaAST.AST
  /** Set where the place holds instances of a class, read as the record of its fields: whether a value is one, by the class's own check. */
  readonly admits?: ((value: object, shape: OwnShape) => boolean) | undefined
  /** Set where the Schema declares no parts: an object that is no data of a term is given, and stored, as it is held. */
  readonly whole?: true
  /** Set where a record's key is one no read reaches, though its Schema takes it: a member that declares it leaves that part out. */
  readonly loses?: boolean
}

export type Guide = ReadonlyArray<GuideEntry>

/** One member of a union beside a value. */
export interface Alternative {
  readonly at: GuideRef
  /** Whether this member's declaration can interpret a field it lends to another member. */
  readonly accepts?: (key: string | symbol, value: unknown, shape: OwnShape) => boolean
  /** Whether it takes the value; `'unsure'` where a check as data left something of it unasked. */
  readonly takes: (
    value: object,
    once: <A>(about: object, part: object, ask: () => A) => A,
    shape?: OwnShape,
  ) => boolean | 'unsure'
  /** What a refusal calls it. */
  readonly name?: string | undefined
}

/** The guide of one value: a whole guide, and where in it the value stands. */
export interface Guided {
  readonly guide: Guide
  readonly at: GuideRef
  /**
   * Set where an Option is opened wherever it stands: a read that carries no Schema, whose guide is of the
   * place it lands in, and a value another Schema declares, which has judged its Options. Elsewhere one the
   * guide does not declare is refused.
   */
  readonly opens?: boolean | undefined
}

/**
 * What a place guide says of one value: the entry that describes it, or `'any'`
 * where the Schema says nothing of what is inside. Under `'any'` data is read as
 * itself, and an object that is no data of a term (a `Redacted`, bytes, a `URL`,
 * a `File`) is given as it is held: a place that declares one of those is `'any'`.
 */
export type PlaceRef = number | 'any'

/**
 * How the value one place of a Schema holds is read whole, to every depth. It is
 * the same guide in the process that made it and on a page, and one reader follows
 * it. The two differ in `Test` alone, as a `Check` and a `PortableCheck` do
 * (`valueCheck.ts`): with `never` a guide is plain data. A Schema that needs a
 * `Tested` check to be read has no such guide, and `Compile` and the bundle
 * encoder refuse the read by name.
 *
 * Every check is asked of what the place holds, not of what it reads as.
 */
export type PlaceEntry<Test> =
  /** Text, a number, a date and the like, converted; any other object is refused. */
  | { readonly _tag: 'Scalar' }
  /** A place no path is built through: a scalar there is converted, and any object is refused with `detail`. */
  | {
      readonly _tag: 'Refused'
      readonly detail: string
      /** Set at a record's key no read reaches: a member of a union that declares it leaves that part out. */
      readonly loses?: true
    }
  | { readonly _tag: 'Option'; readonly inner: PlaceRef }
  /** An array, or a keyed list: its leading `elements`, then `rest`, then the last ones, `after`. */
  | {
      readonly _tag: 'List'
      readonly elements: ReadonlyArray<PlaceRef>
      readonly rest: PlaceRef | null
      readonly after: ReadonlyArray<PlaceRef>
    }
  /** A declared set, read as its canonical list. */
  | { readonly _tag: 'Set'; readonly each: PlaceRef }
  /** The list a set was read as, or one given for it: its members once each, in order. Only a value read once has one. */
  | { readonly _tag: 'Members'; readonly each: PlaceRef }
  | PlaceRecord<Test>
  | PlaceChoice<Test>

/** A record, or an instance of a class (`admits`) read as the record of its fields. */
interface PlaceRecord<Test> {
  readonly _tag: 'Record'
  /** The declared fields. One that holds no value is read as null. */
  readonly fields: ReadonlyArray<readonly [name: string, at: PlaceRef]>
  /**
   * The index signatures, for a key `fields` does not name: the one whose check
   * admits the key's text, every key where it is null. Two that admit it and read
   * it apart are refused by name. A key none takes is not seen.
   */
  readonly rest: ReadonlyArray<readonly [key: CheckOf<Test> | null, at: PlaceRef]>
  readonly admits?: CheckOf<Test>
}

/** What a tag says: a value one literal of a Schema can be. */
type Literal = Extract<CheckOf<never>, { readonly _tag: 'Literals' }>['values'][number]

/**
 * A union, asked of an object alone: a scalar or an absence standing there is
 * converted as a `Scalar` is, whichever member it belongs to.
 * An object no case is for, by its tag or by its test, is refused by name.
 */
interface PlaceChoice<Test> {
  readonly _tag: 'Choice'
  readonly by:
    | {
        readonly _tag: 'Tag'
        readonly tag: string
        readonly cases: ReadonlyArray<readonly [Literal, PlaceRef]>
      }
    /**
     * Of the members whose check admits the value, those that keep most of it, where they read it alike.
     * One whose check leaves something unasked (`TestAsData`) wins over no other. `names` is what a
     * refusal calls each.
     */
    | {
        readonly _tag: 'Test'
        readonly cases: ReadonlyArray<readonly [CheckOf<Test>, PlaceRef]>
        readonly names?: ReadonlyArray<string>
      }
}

/** Why a union's value is not read: two members take it and read it apart. */
export const readApart = (names?: readonly [string | undefined, string | undefined]): string =>
  names?.[0] === undefined || names[1] === undefined
    ? 'two alternatives of a union take it and read it apart'
    : `two alternatives of a union take it and read it apart: ${names[0]} and ${names[1]}; give each a literal field of its own`

/** Whether an entry is of the kind `tag` names. */
export const isPlace = <Test, Tag extends PlaceEntry<never>['_tag']>(
  entry: PlaceEntry<Test> | undefined,
  tag: Tag,
): entry is Extract<PlaceEntry<Test>, { readonly _tag: Tag }> => entry?._tag === tag

export type PlaceGuide<Test> = ReadonlyArray<PlaceEntry<Test>>

const INDEX = /^(0|[1-9]\d*)$/

/** The entry `at` names; none where it names none, or what it names is undecided. */
export const entryOf = ({ guide, at }: Guided): GuideEntry | undefined =>
  typeof at === 'number' ? guide[at] : undefined

/** Another place of the guide `from` stands in. */
export const stoodAt = (from: Guided, ref: GuideRef | undefined): Guided => ({
  guide: from.guide,
  at: ref ?? null,
  opens: from.opens,
})

/** Whether what a value here holds is read as the value is: by nothing where the place is undecided, and as itself where its Schema says nothing of it. */
const readsAlike = (from: Guided): boolean =>
  from.at === 'undecided' || entryOf(from)?.whole === true

/**
 * Whether the Schema says nothing of what stands here (`Unknown`, or a kind of value a term has no
 * parts for). Every reader asks this before it converts anything: there only text and numbers are
 * put in the form a term reads, and a set, a keyed list, an `undefined` and an Option stay as held.
 */
export const isUndeclared = (from: Guided | undefined): boolean => {
  const entry = from === undefined ? undefined : entryOf(from)
  if (from === undefined || entry === undefined) return false
  // An `undefined` is asked of no choice: a member that says nothing is the one that takes it.
  return entry.cases === undefined
    ? entry.whole === true
    : some(entry.cases, ({ at }) => typeof at === 'number' && from.guide[at]?.whole === true)
}

/** Whether a reader opens an Option that stands here; one it does not open is refused, or kept where nothing is declared. */
export const opensOption = (from: Guided): boolean =>
  from.opens === true || entryOf(from)?.option !== undefined

/** What an Option holds. */
export const insideOption = (from: Guided): Guided =>
  readsAlike(from) ? from : stoodAt(from, entryOf(from)?.option)

/** A member of a set, or an element of a held list. */
export const eachOf = (from: Guided): Guided =>
  readsAlike(from) ? from : stoodAt(from, entryOf(from)?.each)

/** The variant a record is, by the tag it holds: undecided for a tag no variant declares. */
export const variantOf = (from: Guided, tagAt: (tag: string) => unknown): Guided => {
  const variants = entryOf(from)?.variants
  if (variants === undefined) return from
  const tag = tagAt(variants.tag)
  for (let i = 0; i < variants.cases.length; i++) {
    const one = variants.cases[i]!
    if (matchesTag(one[0], tag)) return stoodAt(from, one[1])
  }
  return stoodAt(from, 'undecided')
}

/** Whether the place declares `key` as a field. */
export const declaresKey = (entry: GuideEntry | undefined, key: string | symbol): boolean =>
  entry !== undefined && entry.child !== undefined && entry.child(key) !== undefined

/** What a record holds at `key`, or a list of `length`, which its reader has read already and the list is not asked again. */
export const childOf = (from: Guided, key: string | symbol, length?: () => number): Guided => {
  if (readsAlike(from)) return from
  const entry = entryOf(from)
  if (entry === undefined) return stoodAt(from, null)
  if (entry.child !== undefined) return stoodAt(from, entry.child(key, length))
  if (length !== undefined) {
    if (typeof key === 'symbol' || !matches(INDEX, key)) return stoodAt(from, null)
    const ref = entry.elements?.[+key]
    return stoodAt(from, ref === undefined ? entry.each : ref)
  }
  const fields = entry.fields ?? []
  for (let i = 0; i < fields.length; i++)
    if (fields[i]![0] === key) return stoodAt(from, fields[i]![1])
  return stoodAt(from, entry.rest)
}

/** A place a guide reads a value by. */
export interface PlacedBy<Test> {
  readonly guide: PlaceGuide<Test>
  readonly at: PlaceRef
}

/** The entry a place stands at; none where the Schema says nothing of it. */
export const placedEntry = <Test>({ guide, at }: PlacedBy<Test>): PlaceEntry<Test> | undefined =>
  at === 'any' ? undefined : guide[at]

/** Where a place leads once an Option there is opened. */
export const openedAt = <Test>(placed: PlacedBy<Test>): PlaceRef => {
  const entry = placedEntry(placed)
  return isPlace(entry, 'Option') ? entry.inner : placed.at
}
