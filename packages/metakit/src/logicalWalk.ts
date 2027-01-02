import {
  found,
  hashSetItems,
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectHashSet,
} from './effectValue.js'
import { arrayLayout, BAD_LENGTH, INCONSISTENT_INDEX } from './arrayLayout.js'
import type { OwnShape } from './plainOption.js'
import { shapeOnce } from './copyWalk.js'
import type { viewOriginals } from './handedOver.js'
import { views, isObject } from './stateCopyMarks.js'
import { effectOption, someLike } from './loweredOption.js'
import { comparingFields, plainOption } from './plainOption.js'
import {
  childOf,
  declaresKey,
  isUndeclared,
  eachOf,
  entryOf,
  insideOption,
  opensOption,
  stoodAt,
  variantOf,
  type Guided,
} from './logicalGuide.js'
import {
  claimsList,
  unorderedList,
  isPart,
  PARTIAL_LIST,
  isTable,
  tableRows,
  termRebuild,
  LIST_NOT_MADE_HERE,
} from './loweredTable.js'
import type { KeyedTable } from './keyedTable.js'
import { canonicalizeSet, MEMBERS_APART, type orderFields } from './nodeOrder.js'
import {
  mapMembers,
  arrayProto,
  asText,
  create,
  dateTime,
  facts,
  filter,
  seen,
  hasOwn,
  ownSymbols,
  isArray,
  isFiniteNumber,
  isFrozen,
  listOf,
  marks,
  type Marks,
  objectProto,
  put,
  regExpText,
  regexpProto,
  same,
  setFromRows,
  setItems,
  setProto,
} from './platform.js'
import { SAME_TEXT } from './termText.js'
import { UNDECLARED_OPTION, wellFormed } from './portable.js'
import { isRelationSlot } from './relationSlots.js'

/** What a data property holds; undefined where there is no property, or an accessor, which no reader runs. */
const heldBy = (descriptor: PropertyDescriptor | undefined): unknown =>
  descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined

const dateProto: object = /* @__PURE__ */ (() => Date.prototype)() // at load

/** Why a page declines a value evaluation reads: its host may hold an Option as a plain record. */
export const EITHER_OPTION =
  'a plain Option where its Schema does not say whether the value is one or a record of that shape'

export interface LogicalIngressOptions {
  /** Which places of the value declare an Option, where a page may hold one as plain data. */
  readonly guide?: Guided | undefined
  /** Allow `NaN` / `±Infinity` to pass through for operator-level screening (default false). */
  readonly allowNonFinite?: boolean
  /** Called for each part of the value that is no part of what is read: a key no field declares, a relation's rows. */
  readonly leaves?: (() => void) | undefined
  /** The walk that already checked these properties, where conversion follows a path read. */
  readonly shape?: OwnShape | undefined
  /** Stable originals of views returned by this opaque call. */
  readonly originals?: ReturnType<typeof viewOriginals>
}

/** Share the walk while preserving each caller's private refusal identity. */
export const logicalReader = <R>(
  isRefusal: (value: unknown) => value is R,
  refuse: (reason: 'unsupported' | 'non-finite', at: string, detail: string) => R,
  // Only the native reader has a Schema that can declare symbol fields.
  symbolOrder: typeof orderFields | undefined,
) => {
  const unsupported = (at: string, detail: string): R => refuse('unsupported', at, detail)

  const accessor = (at: string): R => unsupported(at, 'an accessor property, which no reader runs')

  /** True iff `value` has any own accessor property (getter/setter). */
  const hasOwnAccessor = (value: object, shape: OwnShape): boolean => {
    const keys = shape.ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const desc = shape.descriptor(value, keys[at]!)
      if (desc !== undefined && !hasOwn(desc, 'value')) return true
    }
    return false
  }

  const ctorLabel = (proto: object | null, shape: OwnShape): string => {
    if (proto === null) return 'null-prototype object'
    const ctor = heldBy(shape.descriptor(proto, 'constructor'))
    const name = typeof ctor === 'function' ? heldBy(shape.descriptor(ctor, 'name')) : undefined
    return typeof name === 'string' && name.length > 0 ? name : 'Object'
  }

  /** A value that is no object, as the domain holds it. */
  const scalar = (
    value: unknown,
    at: string,
    options: LogicalIngressOptions,
    /** The place of a part of a value; none for the value a term reads, which holds nothing as null. */
    part?: Guided,
  ): unknown => {
    switch (typeof value) {
      case 'boolean':
        return value
      case 'string':
        return wellFormed(value)
      case 'number':
        if (!isFiniteNumber(value)) {
          return options.allowNonFinite ? value : refuse('non-finite', at, `gave ${asText(value)}`)
        }
        return same(value, -0) ? 0 : value
      default:
        return value === undefined || value === null
          ? value === undefined && isUndeclared(part)
            ? value
            : null
          : options.guide === undefined
            ? unsupported(at, `a ${typeof value} is outside the logical domain`)
            : value
    }
  }

  /** How a value held inside another is read: the same conversion, under the same ancestors. */
  type Read = (value: unknown, guide?: Guided) => unknown

  /** `items` each read: `items` itself where none changed, or the first refusal. */
  const membersOf = <Items extends ArrayLike<unknown>>(
    items: Items,
    read: Read,
  ): Items | ReadonlyArray<unknown> | R => {
    return mapMembers(items, item => read(item), isRefusal)
  }

  /** The canonical sorted deduplicated list of a set's `items`, each read. */
  const setOf = (items: ArrayLike<unknown>, at: string, read: Read, shape: OwnShape): unknown => {
    const members = comparingFields(shape, () => membersOf(items, read))
    if (isRefusal(members)) return members
    let apart = false
    const refuse = () => {
      apart = true
    }
    const keys = shape.fields?.declared
    let incomparable = false
    let fields
    if (keys !== undefined) {
      if (symbolOrder === undefined) return unsupported(at, 'a symbol field on a portable page')
      fields = symbolOrder(keys, () => {
        incomparable = true
      })
    }
    const list = canonicalizeSet(members, refuse, fields, shape)
    if (incomparable)
      return unsupported(at, 'a set whose declared symbol fields give no consistent order')
    return apart ? unsupported(at, MEMBERS_APART) : list
  }

  /**
   * A plain array or record with each own enumerable data property read:
   * `value` itself where nothing changed. A hole, a symbol that is no
   * relation's (and any symbol of an array), a property an array
   * holds beside its elements, a non-enumerable property, an accessor and two
   * keys of one well-formed text are refused by name.
   */
  const plainOf = (
    guide: Guided | undefined,
    value: object,
    proto: object | null,
    at: string,
    read: Read,
    shape: OwnShape,
    leaves: LogicalIngressOptions['leaves'],
  ): unknown => {
    const list = isArray(value)
    const layout = list ? arrayLayout(value, shape) : undefined
    if (list && layout === undefined) return unsupported(at, BAD_LENGTH)
    if (layout !== undefined) {
      // A gap is refused before an element or a property beside the elements is.
      for (let index = 0; index < layout.end; index++) {
        if (shape.descriptor(value, index) === undefined) return unsupported(at, INCONSISTENT_INDEX)
      }
      if (layout.end < layout.length) {
        return unsupported(
          at,
          shape.descriptor(value, layout.end) === undefined
            ? 'a sparse array is outside the logical domain'
            : INCONSISTENT_INDEX,
        )
      }
    }
    const what = list ? 'an array' : 'a record'
    const out: object = list ? [] : proto === null ? create(null) : {}
    const keys = layout?.keys ?? shape.ownKeys(value)
    const entry = guide === undefined ? undefined : entryOf(guide)
    const length = layout === undefined ? undefined : () => layout.length
    // An instance is read as the record of its fields.
    let changed =
      views.has(value) ||
      (list && unorderedList(value)) ||
      (!list && proto !== null && proto !== objectProto)
    let symbols = false
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k]!
      if (list && key === 'length') continue
      const callers = typeof key === 'symbol' && !list && !isRelationSlot(key)
      const isField = callers && declaresKey(entry, key)
      symbols ||= isField
      if (callers && !isField && guide !== undefined) {
        // A caller's symbol no field declares is no part of a record read by its Schema. Under `Unknown` nothing says so: it goes with the value, and no operator asks for it.
        const own = shape.descriptor(value, key)
        if (entry?.whole === true && own?.enumerable === true) {
          if (!hasOwn(own, 'value')) return accessor(at)
          put(out, key, own.value)
        } else {
          if (leaves !== undefined) leaves()
          changed = true
        }
        continue
      }
      if (typeof key === 'symbol' && !isField && (list || !isRelationSlot(key))) {
        return unsupported(at, `${what} with a symbol-keyed own property`)
      }
      if (layout !== undefined && key === layout.extra) {
        return unsupported(at, 'an array with an extra own property')
      }
      const descriptor = shape.descriptor(value, key)
      if (descriptor === undefined || !descriptor.enumerable) {
        return unsupported(at, `${what} with a non-enumerable own ${list ? 'element' : 'property'}`)
      }
      if (!hasOwn(descriptor, 'value')) return accessor(at)
      const name = typeof key === 'string' ? wellFormed(key) : key
      if (hasOwn(out, name)) {
        return unsupported(at, SAME_TEXT)
      }
      const undeclared =
        entry?.finish !== undefined &&
        entry.child !== undefined &&
        typeof key === 'string' &&
        entry.child(key, length) === undefined
      const child =
        guide !== undefined && (isField || typeof key === 'string') && !undeclared
          ? childOf(guide, key, length)
          : undefined
      if (leaves !== undefined && (undeclared || (typeof key === 'symbol' && !isField))) leaves()
      // A key the place does not declare is no part of the value: named for `finish`, and not read.
      const next = undeclared ? null : read(descriptor.value, child)
      if (isRefusal(next)) return next
      if (name !== key || !same(next, descriptor.value)) changed = true
      put(out, name, next)
    }
    // Of what was read here, never of `value`: it may hold something else when it is asked again.
    const made = entry?.finish === undefined ? out : entry.finish(out)
    if (typeof made === 'string') return unsupported(at, made)
    // finish can also supply a missing symbol field. An alias under Unknown
    // must still be given the original record, with no declared fields.
    if ((symbols || made !== out) && shape.fields?.active) {
      const fields = filter(
        ownSymbols(made),
        key => !isRelationSlot(key) && declaresKey(entry, key),
      )
      if (fields.length > 0) {
        const declared = (shape.fields.declared ??= facts())
        const identities = seen()
        for (let i = 0; i < fields.length; i++) identities.add(fields[i])
        declared.set(made, { names: fields, declares: identities.has })
        return made
      }
    }
    return changed || made !== out ? made : value
  }

  /**
   * A held list with its rows read. A place declares it as a list, so a read by one gives an array.
   * With no place, or one that declares nothing, it is itself where no row changed, else rebuilt from them, or their plain list
   * where it does not rebuild.
   */
  const heldListOf = (value: KeyedTable, read: Read, declared: boolean): unknown => {
    const rows = tableRows(value)!
    const next = membersOf(rows, read)
    if (isRefusal(next)) return next
    // The table may keep `rows`: what is given out is another array, unless none can change it.
    if (declared) return next === rows && !isFrozen(rows) ? listOf(rows) : next
    return next === rows ? value : termRebuild(value, next)
  }

  /** An object that is no refusal and no ancestor of itself. */
  const objectOf = (
    value: object,
    at: string,
    read: Read,
    shape: OwnShape,
    guide: Guided | undefined,
    leaves: LogicalIngressOptions['leaves'],
    /** Whether it is a part of the value read, and not that value. */
    inside: boolean,
  ): unknown => {
    const asked = guide === undefined ? undefined : entryOf(guide)
    if (guide !== undefined && asked?.choose !== undefined) {
      const chosen = asked.choose(value, shape)
      return typeof chosen === 'string'
        ? unsupported(at, chosen)
        : objectOf(value, at, read, shape, stoodAt(guide, chosen), leaves, inside)
    }
    const undeclared = isUndeclared(guide)
    const each = guide === undefined ? undefined : eachOf(guide)
    const member = (item: unknown) => read(item, each)
    // A plain Some record is data unless the page's guide says this place declares an Option.
    const plain = guide === undefined ? undefined : plainOption(value, shape)
    if (plain !== undefined && guide?.at === 'undecided') return unsupported(at, EITHER_OPTION)
    const declared = asked?.option !== undefined
    const option = effectOption(value, shape) ?? (declared ? plain : undefined)
    if (option !== undefined) {
      if (option.read === 'accessor') {
        return unsupported(at, 'an Option whose tag or value is an accessor, which no reader runs')
      }
      if (guide !== undefined && !undeclared && !opensOption(guide))
        return unsupported(at, UNDECLARED_OPTION)
      // Its Schema is `Unknown`: it stays an Option, and is refused by whoever must know it.
      if (option.read === 'none') return undeclared ? value : null
      if (undeclared) {
        const next = member(option.held)
        return isRefusal(next)
          ? next
          : same(next, option.held)
            ? value
            : someLike(value, next, shape)
      }
      return read(option.held, guide === undefined ? undefined : insideOption(guide))
    }
    const proto: object | null = shape.prototypeOf(value)
    // JavaScript Set: exact Set.prototype, no own properties.
    if (proto === setProto) {
      if (shape.ownKeys(value).length > 0)
        return unsupported(at, 'a Set with own properties is outside the logical domain')
      // A term reads a set as its list, declared or not; a part no Schema describes is no term's value.
      if (!undeclared || !inside) return setOf(setItems(value), at, member, shape)
      const items = setItems(value)
      const next = membersOf(items, member)
      return isRefusal(next) ? next : next === items ? value : setFromRows(next)
    }
    if (isEffectHashSet(value, shape)) {
      if (hasOwnAccessor(value, shape)) return accessor(at)
      return undeclared ? value : setOf(hashSetItems(value, shape), at, member, shape)
    }
    if (isPart(value)) return unsupported(at, PARTIAL_LIST)
    if (isTable(value)) return heldListOf(value, member, guide !== undefined && !undeclared)
    if (claimsList(value, shape.descriptor)) return unsupported(at, LIST_NOT_MADE_HERE)

    // Allowed atomic Effect / host data types (L2 table in design doc):
    // Date, RegExp, DateTime.Utc (not Zoned), Duration, BigDecimal.
    const host =
      (proto === dateProto && dateTime(value) !== undefined) ||
      (proto === regexpProto && regExpText(value) !== undefined)
    const time = !host && isEffectDateTime(value, shape)
    if (time && heldBy(found(value, '_tag', shape)) !== 'Utc') {
      return unsupported(at, 'DateTime.Zoned is outside the logical domain; use DateTime.Utc')
    }
    if (host || time || isEffectDuration(value, shape) || isEffectDecimal(value, shape)) {
      return hasOwnAccessor(value, shape) ? accessor(at) : value
    }
    // Plain arrays (exact Array.prototype) and records (`Object.prototype` or none). Where a place
    // declares a record's fields its Schema takes any object holding them, and they are what is read.
    if (
      asked?.admits !== undefined
        ? asked.admits(value, shape)
        : isArray(value)
          ? proto === arrayProto
          : proto === objectProto || proto === null || asked?.finish !== undefined
    ) {
      const variant =
        guide === undefined
          ? undefined
          : variantOf(guide, tag => heldBy(shape.descriptor(value, tag)))
      return plainOf(variant, value, proto, at, read, shape, leaves)
    }
    if (undeclared) return value
    return unsupported(
      at,
      `a value outside the logical domain (class instance: ${ctorLabel(proto, shape)})`,
    )
  }

  const normalizeInner = (
    value: unknown,
    at: string,
    options: LogicalIngressOptions,
    ancestors: Marks,
    guide: Guided | undefined,
    shape: OwnShape,
    inside: boolean,
  ): unknown => {
    if (!isObject(value)) return scalar(value, at, options, guide)
    const normalize = (value: object) => {
      // Only a child of the supplied container is raw here. A root may be a
      // diagnostic returned by a preceding read.
      if (inside && shape.refused !== undefined) {
        const issue = shape.refused(value)
        if (issue !== undefined) return unsupported(at, issue)
      }
      if (isRefusal(value)) return value
      if (ancestors.has(value)) return unsupported(at, 'a value that holds itself')
      ancestors.add(value)
      try {
        return objectOf(
          value,
          at,
          (held, child) => normalizeInner(held, at, options, ancestors, child, shape, true),
          shape,
          guide,
          options.leaves,
          inside,
        )
      } finally {
        ancestors.delete(value)
      }
    }
    return options.originals === undefined
      ? normalize(value)
      : options.originals.read(value, normalize)
  }

  /**
   * Single Schema-free ingress function (Row 296, Decisions 3 & 4): recursively
   * converts `value` to MetaKit's logical domain, or returns a structured
   * `Node.Refusal` naming `at` if `value` lies outside the domain.
   */
  const toLogicalValue = (
    value: unknown,
    at: string,
    options: LogicalIngressOptions = {},
  ): unknown => {
    if (!isObject(value)) return scalar(value, at, options)
    try {
      const shape = options.shape ?? shapeOnce()
      return normalizeInner(
        value,
        at,
        options,
        marks(),
        options.guide,
        shape.fields === undefined
          ? { ...shape, fields: { active: false, declared: undefined } }
          : shape,
        false,
      )
    } catch {
      return unsupported(at, 'a value whose reading throws')
    }
  }

  return { unsupported, accessor, toLogicalValue }
}
