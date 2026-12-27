import { asEffectOption, readEffectOption, someLike } from './loweredOption.js'
import { isPart, isTable, tableRows, termRebuild } from './loweredTable.js'
import { directShape, type OwnShape } from './plainOption.js'
import {
  create,
  define,
  facts,
  hasOwn,
  isArray,
  protoOf,
  put,
  recordPrototype,
  same,
  setFromRows,
  setItems,
  setProto,
} from './platform.js'
import { SAME_TEXT, wellFormed } from './portable.js'
import { isRelationSlot } from './relationSlots.js'

export { SAME_TEXT }

/** A number as a term reads it: there is one zero. */
export const readNumber = (value: number): number => (value === 0 ? 0 : value)

/** What the place a value stands at declares of it, followed to every depth. */
export interface HeldPlace {
  /** The place of `value` itself, where a union chooses among members. */
  readonly of: (value: object, shape: OwnShape) => HeldPlace | undefined
  readonly inside: () => HeldPlace
  readonly each: () => HeldPlace
  readonly declares: (key: PropertyKey, length?: () => number) => boolean
  /** Whether it declares the symbol `key` as a field, read as any other. */
  readonly reads: (key: string | symbol) => boolean
  readonly child: (key: string | symbol, length?: () => number) => HeldPlace
}

/**
 * Keep sharing on an unchanged read. Only complete leaves enter here, never a fold source. With a
 * `place`, whose read refuses nothing of the value, a key it does not declare is left out.
 */
export const termText = (
  value: unknown,
  reject: (detail: string) => never,
  shape: OwnShape = directShape,
  // Coverage must also allow copying any numeric field on its own.
  numberRead?: (value: number) => unknown,
  place?: HeldPlace,
): unknown => {
  const scalar = (part: unknown) => {
    if (typeof part === 'string') return wellFormed(part)
    if (numberRead && typeof part === 'number') return numberRead(part)
    return part
  }
  if (typeof value !== 'object' || value === null) return scalar(value)
  const seen = facts<object, unknown>()
  /** `rows` each read; `rows` itself where none changed. */
  const membersOf = (rows: ReadonlyArray<unknown>, each: HeldPlace): ReadonlyArray<unknown> => {
    const out: Array<unknown> = []
    let changed = false
    for (let i = 0; i < rows.length; i++) {
      const next = visit(rows[i], each)
      changed ||= !same(next, rows[i])
      put(out, i, next)
    }
    return changed ? out : rows
  }
  const visit = (part: unknown, from?: HeldPlace): unknown => {
    if (typeof part !== 'object' || part === null) return scalar(part)
    // One object may stand at two places, which declare different keys of it.
    if (from !== undefined) return project(part, from.of(part, shape))
    const prior = seen.get(part)
    if (prior !== undefined) return prior
    seen.set(part, part)
    const next = project(part)
    seen.set(part, next)
    return next
  }
  const project = (part: object, at?: HeldPlace): unknown => {
    if (isTable(part)) {
      if (isPart(part)) return part
      const rows = tableRows(part)!
      const next = at === undefined ? visit(rows) : membersOf(rows, at.each())
      return next !== rows && isArray(next) ? termRebuild(part, next) : part
    }
    const held = asEffectOption(part)
    if (held !== undefined) {
      const option = readEffectOption(held, shape)
      if (option?.read !== 'some') return part
      const next = visit(option.held, at?.inside())
      return same(next, option.held) ? part : someLike(held, next)
    }
    const proto: object | null = protoOf(part)
    if (proto === setProto) {
      const rows = setItems(part)
      let changed = false
      for (let i = 0; i < rows.length; i++) {
        const item = visit(rows[i], at?.each())
        changed ||= !same(item, rows[i])
        rows[i] = item
      }
      return changed ? setFromRows(rows) : part
    }
    const list = isArray(part)
    if (!list && !recordPrototype(proto)) return part
    // cast: an object's own keys are text and symbols; only the name it is asked by may be a number
    const keys = shape.ownKeys(part) as ReadonlyArray<string | symbol>
    let out: object | undefined
    const length = list ? () => part.length : undefined
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const field = shape.descriptor(part, key)
      if (field === undefined) continue
      // Metadata travels with a row, outside the value a term denotes.
      const data =
        (typeof key === 'string' || at?.reads(key) === true) &&
        field.enumerable &&
        hasOwn(field, 'value')
      const name = data && typeof key === 'string' ? wellFormed(key) : key
      const leaves =
        at !== undefined &&
        !(list && key === 'length') &&
        !(typeof key === 'symbol' && isRelationSlot(key)) &&
        !at.declares(key, length)
      const next = data && !leaves ? visit(field.value, at?.child(key, length)) : field.value
      if (out === undefined) {
        if (!leaves && name === key && same(next, field.value)) continue
        const copy: object = list ? [] : create(proto)
        out = copy
        for (let j = 0; j < i; j++) {
          const earlier = keys[j]!
          const held = shape.descriptor(part, earlier)
          if (held !== undefined) define(out, earlier, held)
        }
      }
      if (leaves) continue
      if (data && hasOwn(out, name)) return reject(SAME_TEXT)
      if (data) put(out, name, next)
      else define(out, name, field)
    }
    return out ?? part
  }
  return visit(value, place)
}
