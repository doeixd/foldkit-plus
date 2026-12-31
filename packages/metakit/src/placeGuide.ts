/**
 * How the value a Schema's place holds is read whole, to every depth: the
 * guide the one conversion (`logicalWalk.ts`) follows, written from the Schema
 * once. A record is read as exactly the fields it declares, one that holds
 * nothing as null, and an alternative of a union as the member that takes the
 * value. A literal beside such a place is completed by the same parts
 * (`literalWhole.ts`).
 *
 * Unlike the guide a page is given (`passes/logicalGuide.ts`), which says
 * where Options are and is printed as data, this one asks the Schema's own
 * tests and stays in the process that made it.
 */
import { keptGuides } from './keptSchemas.js'
import { memoized } from './memoized.js'
import { rememberList } from './directHeld.js'
import { Option, SchemaAST } from 'effect'
import { toLogicalValue } from './logicalDomain.js'
import {
  GUIDE_DEPTH,
  type Alternative,
  type Guide,
  type GuideEntry,
  type Guided,
  type GuideRef,
} from './logicalGuide.js'
import { effectOption } from './loweredOption.js'
import { positionOf } from './listElement.js'
import { memberName } from './memberName.js'
import { isRefusal } from './nodeOps.js'
import { same } from './loweredBase.js'
import { sets } from './loweredSets.js'
import { heldAs } from './pathSchemaLists.js'
import { type Fields, fieldsOf, inOption, mayBeObject, partsOf, tagOf } from './placeParts.js'
import { append, concat, facts, filter, map, some, table } from './platform.js'
import { optionAmbiguity } from './optionAmbiguity.js'
import { chooserOf, onlyDeclared } from './placeChoice.js'
import { seenBy } from './placeSeen.js'
import { keptOfMade } from './stateCopyMarks.js'
import { storedTextOf } from './readText.js'
import { flatUnion } from './schemaUnion.js'
import { admitsType } from './typeAdmits.js'
import { takesHeld } from './wholeWalk.js'

type Entry = { -readonly [K in keyof GuideEntry]: GuideEntry[K] }

const ENDLESS = 'a Schema that never ends, deeper than a term reads one'

/** A record's fields, and the guide of what each key holds. */
interface Declared extends Pick<Fields, 'names' | 'symbols' | 'declares'> {
  readonly refAt: (key: string | symbol) => GuideRef | undefined
}

const chooser = /* @__PURE__ */ chooserOf({
  toLogicalValue,
  isRefusal,
  same: (left, right) => same(left, right, sets),
  optionOf: value => effectOption(value),
})

const guideOf = (root: SchemaAST.AST): Guided => {
  const guide: Array<Entry> = []
  const known = facts<SchemaAST.AST, GuideRef>()
  const refused = table<string, GuideRef>()
  const choose = chooser(guide)

  /** A member beside a value, its check asked once of each part of a copy. */
  const alternative = (member: SchemaAST.AST): Alternative => {
    const type = SchemaAST.toType(member)
    const own: Alternative = {
      at: refOf(member),
      name: memberName(member),
      takes: (value, once) => once(own, value, () => takesHeld(type, value)),
      accepts: (key, value) => {
        const parts = partsOf(member)
        if (parts.kind !== 'record') return false
        const field = fieldsOf(parts.record).placeAt(key)
        return field.kind === 'described' && takesHeld(SchemaAST.toType(field.raw), value)
      },
    }
    return own
  }

  /** What a value of `ast` may be, its Suspends and unions opened. */
  const alternatives = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
    map(flatUnion(ast), heldAs)

  let depth = 0
  const refOf = (ast: SchemaAST.AST): GuideRef => {
    const written = known.get(ast)
    if (written !== undefined) return written
    if (depth >= GUIDE_DEPTH) return refusing(ENDLESS)
    depth++
    const ref = refOfNew(ast)
    depth--
    return ref
  }

  const refOfNew = (ast: SchemaAST.AST): GuideRef => {
    const members = filter(alternatives(ast), mayBeObject)
    const only = members[0]
    if (only === undefined) {
      known.set(ast, null)
      return null
    }
    if (members.length === 1 && only !== ast) {
      const ref = refOf(only)
      known.set(ast, ref)
      return ref
    }
    // Asked of the whole place, wherever it stands: a field, a row, a member or the root.
    const mixed = optionAmbiguity([ast])
    if (mixed !== undefined) {
      const ref = refusing(mixed)
      known.set(ast, ref)
      return ref
    }
    const entry: Entry = { of: only !== undefined && members.length === 1 ? only : ast }
    const at = guide.length
    append(guide, entry)
    known.set(ast, at)
    if (members.length === 1) describe(entry, only)
    else {
      const type = SchemaAST.toType(ast)
      const cases = map(members, alternative)
      const tagged = Option.isSome(tagOf(members))
      const kept = keptOfMade<GuideRef | string>()
      entry.cases = cases
      entry.choose = (value, shape) =>
        kept(value, () => {
          const seen = seenBy(shape)
          const copy = seen.copyOf(type, value)
          if (typeof copy !== 'string')
            return seen.once(cases, copy, () => choose(cases, copy, shape, seen.once, tagged))
          // What one member has no copy for, another may hold as it is: each is shown its own.
          const copies = facts<Alternative, object>()
          for (let each = 0; each < cases.length; each++) {
            const own = seen.copyOf(SchemaAST.toType(members[each]!), value)
            if (typeof own !== 'string') copies.set(cases[each]!, own)
          }
          return some(cases, by => copies.get(by) !== undefined)
            ? choose(cases, value, shape, seen.once, tagged, by => copies.get(by))
            : copy
        })
    }
    return at
  }

  /** A place no path is built through: its scalars have one reading, and all else is refused with the path's reason. */
  const refusing = (detail: string, loses = false): GuideRef => {
    const known = refused.get(detail)
    if (known !== undefined) return known
    const at = guide.length
    append(guide, { choose: () => detail, loses } satisfies Entry)
    refused.set(detail, at)
    return at
  }

  const describe = (entry: Entry, member: SchemaAST.AST): void => {
    const parts = partsOf(member)
    switch (parts.kind) {
      case 'option':
        entry.option = refOf(parts.inner)
        return
      case 'set':
        entry.each = refOf(parts.element)
        return
      case 'list':
        describeList(entry, parts.list)
        return
      case 'record':
        if (parts.instance) entry.admits = instanceOf(SchemaAST.toType(member))
        describeRecord(entry, parts.record)
        return
      // A kind of value a term has no parts for: a Redacted, bytes, a value under `Unknown`.
      case 'none':
        entry.whole = true
    }
  }

  /** Effect's check of a class asks whether the value is an instance, and its fields are read by their own guides. */
  const instanceOf = (type: SchemaAST.AST): NonNullable<GuideEntry['admits']> => {
    const own = {}
    return (value, shape) => {
      const seen = seenBy(shape)
      const copy = seen.copyOf(type, value)
      return typeof copy !== 'string' && seen.once(own, copy, () => admitsType(type, copy))
    }
  }

  const describeList = (entry: Entry, list: SchemaAST.Arrays): void => {
    // A fold may return a row without its index only where every position reads alike.
    const each = positionOf(list, Infinity, 0)
    entry.each = Option.match(each, { onNone: () => null, onSome: refOf })
    if (
      entry.of === list &&
      list.elements.length === 0 &&
      list.rest.length === 1 &&
      typeof entry.each === 'number' &&
      guide[entry.each]?.of === list.rest[0] &&
      SchemaAST.isUnion(list.rest[0]!)
    ) {
      const row = guide[entry.each]!
      const type = SchemaAST.toType(list.rest[0]!)
      rememberList(entry, row, guide, (at, value, shape) => {
        // A later row can force the ordinary choice. Share its snapshot and question.
        const seen = seenBy(shape)
        const copy = seen.copyOf(type, value)
        return typeof copy !== 'string' && row.cases?.[at]?.takes(copy, seen.once) === true
      })
    }
    entry.child = (key, length) =>
      typeof key === 'symbol'
        ? undefined
        : Option.getOrUndefined(
            Option.map(positionOf(list, length === undefined ? Infinity : length(), +key), refOf),
          )
  }

  const declaredBy = (record: SchemaAST.Objects): Declared => {
    const { names, symbols, declares, placeAt } = fieldsOf(record)
    const refs = table<string | symbol, { readonly ref: GuideRef | undefined }>()
    return {
      names,
      symbols,
      declares,
      refAt: key => {
        const known = refs.get(key)
        if (known !== undefined) return known.ref
        const place = placeAt(key)
        const ref =
          place.kind === 'described'
            ? refOf(place.raw)
            : place.kind === 'unsupported'
              ? refusing(place.detail, !place.mixed)
              : undefined
        // A dictionary's keys are the caller's, and many.
        if (declares(key)) refs.set(key, { ref })
        return ref
      },
    }
  }

  const describeRecord = (entry: Entry, record: SchemaAST.Objects): void => {
    const declared = declaredBy(record)
    entry.child = key => declared.refAt(key)
    if (
      record.indexSignatures.length === 0 &&
      declared.symbols.length === 0 &&
      entry.admits === undefined
    )
      entry.closedNames = declared.names
    entry.finish = onlyDeclared(
      entry.closedNames ?? concat<string | symbol>(declared.names, declared.symbols),
      key => declared.declares(key) || declared.refAt(key) !== undefined,
    )
  }

  return { guide: guide satisfies Guide, at: refOf(root) }
}

/** The guide of a value a path ends at: the path has opened the Option there. */
export const openedGuideOf = (ast: SchemaAST.AST): Guided => readGuideOf(inOption(ast))

/** How a value held at a place of `ast` is read whole. */
export const readGuideOf = /* @__PURE__ */ memoized(guideOf, keptGuides) // state: one guide per immutable Schema node

/**
 * Whether a value moved from `from` to `to`, its Option opened, stays as it is held: the two places
 * hold alike. What a term reads of it does not always say what was held (which way an Option of a
 * nullable value holds nothing), so no plan could make it again.
 */
export const movesAsHeld = (from: SchemaAST.AST, to: SchemaAST.AST): boolean =>
  storedTextOf(from) === storedTextOf(inOption(to))
