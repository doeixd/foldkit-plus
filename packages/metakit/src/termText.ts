import { asEffectOption, readEffectOption } from './loweredOption.js'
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
import { wellFormed } from './portable.js'

export const SAME_TEXT = 'a record with distinct keys that normalize to the same well-formed text'

/** Keep sharing on an unchanged read. Only complete leaves enter here, never a fold source. */
export const termText = (
  value: unknown,
  reject: (detail: string) => never,
  shape: OwnShape = directShape,
  // Coverage must also allow copying any numeric field on its own.
  numberRead?: (value: number) => unknown,
): unknown => {
  const scalar = (part: unknown) => {
    if (typeof part === 'string') return wellFormed(part)
    if (numberRead && typeof part === 'number') return numberRead(part)
    return part
  }
  if (typeof value !== 'object' || value === null) return scalar(value)
  const seen = facts<object, unknown>()
  const visit = (part: unknown): unknown => {
    if (typeof part !== 'object' || part === null) return scalar(part)
    const prior = seen.get(part)
    if (prior !== undefined) return prior
    seen.set(part, part)
    const next = project(part)
    seen.set(part, next)
    return next
  }
  const project = (part: object): unknown => {
    if (isTable(part)) {
      if (isPart(part)) return part
      const rows = tableRows(part)!
      const next = visit(rows)
      return next !== rows && isArray(next) ? termRebuild(part, next) : part
    }
    const held = asEffectOption(part)
    if (held !== undefined) {
      const option = readEffectOption(held, shape)
      if (option?.read !== 'some') return part
      const next = visit(option.held)
      if (same(next, option.held)) return part
      const out: object = create(protoOf(held))
      put(out, 'value', next)
      return out
    }
    const proto: object | null = protoOf(part)
    if (proto === setProto) {
      const rows = setItems(part)
      let changed = false
      for (let i = 0; i < rows.length; i++) {
        const item = visit(rows[i])
        changed ||= !same(item, rows[i])
        rows[i] = item
      }
      return changed ? setFromRows(rows) : part
    }
    const list = isArray(part)
    if (!list && !recordPrototype(proto)) return part
    const keys = shape.ownKeys(part)
    let out: object | undefined
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const field = shape.descriptor(part, key)
      if (field === undefined) continue
      // Metadata travels with a row, outside the value a term denotes.
      const data = typeof key === 'string' && field.enumerable && hasOwn(field, 'value')
      const name = data ? wellFormed(key) : key
      const next = data ? visit(field.value) : field.value
      if (out === undefined) {
        if (name === key && same(next, field.value)) continue
        const copy: object = list ? [] : create(proto)
        out = copy
        for (let j = 0; j < i; j++) {
          const earlier = keys[j]!
          const held = shape.descriptor(part, earlier)
          if (held !== undefined) define(out, earlier, held)
        }
      }
      if (data && hasOwn(out, name)) return reject(SAME_TEXT)
      if (data) put(out, name, next)
      else define(out, name, field)
    }
    return out ?? part
  }
  return visit(value)
}
