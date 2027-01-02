/**
 * A held value walked by its parts, whatever holds them: a table by its rows, a set by its members,
 * an `Option` by what it holds. `unheld` gives the value with each table as its rows; a reader that
 * must know whether a some holds nothing asks `holdsSomeOfNothing`.
 */
import { Option } from 'effect'
import type { Copying } from './copyWalk.js'
import { isEffectOption } from './effectValue.js'
import { effectOption } from './loweredOption.js'
import { isPart, noteUnordered, tableRows, unorderedList } from './loweredTable.js'
import { madeAs } from './made.js'
import type { OptionRead } from './plainOption.js'
import { isRelationSlot } from './relationSlots.js'
import { descriptorOf, isArray, listOf, ownKeys, setFromRows, setItems } from './platform.js'

/** Only real Options hold a value to visit. Never invoke an accessor. */
export const mappedOption = (
  part: object,
  visit: (value: unknown) => unknown,
  read?: OptionRead,
): Option.Option<unknown> | undefined => {
  if (!isEffectOption(part)) return undefined
  const held = read ?? effectOption(part)
  if (held?.read !== 'some') return part
  const next = visit(held.held)
  return Object.is(next, held.held) ? part : Option.some(next)
}

/** Whether `value` holds, at any depth, a `Some` of null or undefined. A part no reader opens holds none. */
export const holdsSomeOfNothing = (value: unknown, walk?: Copying): boolean => {
  const met = new Set<object>()
  const holds = (part: unknown): boolean => {
    if (typeof part !== 'object' || part === null || met.has(part)) return false
    met.add(part)
    const option = walk?.reads?.options?.get(part) ?? effectOption(part)
    if (option !== undefined)
      return option.read === 'some' && ((option.held ?? null) === null || holds(option.held))
    const rows = tableRows(part) ?? (isArray(part) ? part : undefined)
    if (rows !== undefined) return listOf(rows).some(holds)
    if (Object.getPrototypeOf(part) === Set.prototype) return listOf(setItems(part)).some(holds)
    return ownKeys(part).some(key => holds(descriptorOf(part, key)?.value))
  }
  return holds(value)
}

/** Whether a literal can hold `value`: its own `Option` is opened, so not one that is the answer of a read. */
export const fitsLiteral = (value: unknown): boolean => effectOption(value) === undefined

/** A literal loses the order check of a set. A residual array also loses the
 * read of its elements, which may still hold sets in their stored form. */
export const unheldLiteral = (
  value: unknown,
  walk: Copying,
  use: 'known' | 'residual' = 'known',
): Option.Option<unknown> => {
  let fits = true
  const plain = unheld(value, walk, 'literal', kind => {
    if (kind === 'unordered' || (use === 'residual' && (kind === 'symbol' || isArray(value))))
      fits = false
  })
  return fits ? Option.some(plain) : Option.none()
}

/** Project whole tables to rows, preserving containers, related rows and partial tables. */
export const unheld = (
  value: unknown,
  walk?: Copying,
  mode: 'read' | 'literal' = 'read',
  onPart?: (kind: 'unordered' | 'held' | 'symbol') => void,
): unknown => {
  if (typeof value !== 'object' || value === null) return value
  const copies = new Map<object, unknown>()
  const visit = (part: unknown): unknown => {
    if (typeof part !== 'object' || part === null || isPart(part)) return part
    if (copies.has(part)) return copies.get(part)
    copies.set(part, part)
    const result = project(part)
    copies.set(part, result)
    return result
  }
  const project = (part: object): unknown => {
    if (onPart && unorderedList(part)) {
      onPart('unordered')
      return part
    }
    const rows = tableRows(part)
    if (rows !== undefined) return visit(rows)
    // Only data is projected. A definition's private identity would be lost on a copy.
    if (madeAs(part) !== undefined) return part
    const source = walk?.reads?.snapshots?.get(part) ?? part
    const option = mappedOption(part, visit, walk?.reads?.options?.get(part))
    if (option !== undefined) return option
    const proto: unknown = Object.getPrototypeOf(source)
    if (proto === Set.prototype) {
      onPart?.('held')
      const items = setItems(part)
      let changed = false
      for (let at = 0; at < items.length; at++) {
        const next = visit(items[at])
        if (!Object.is(next, items[at])) {
          items[at] = next
          changed = true
        }
      }
      return changed ? setFromRows(listOf(items)) : part
    }
    const list = Array.isArray(part)
    if (list ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return part
    const out: object = list ? [] : {}
    if (proto === null) Object.setPrototypeOf(out, null)
    let changed = false
    for (const key of ownKeys(source)) {
      // A literal has no Schema to distinguish declared symbols from attachments.
      if (typeof key === 'symbol' && !isRelationSlot(key)) onPart?.('symbol')
      const field = descriptorOf(source, key)
      if (!field) continue
      if (Object.hasOwn(field, 'value')) {
        const next = visit(field.value)
        if (!Object.is(next, field.value)) {
          field.value = next
          changed = true
        }
      }
      Object.defineProperty(out, key, field)
    }
    if (changed && isArray(out) && unorderedList(part)) noteUnordered(out)
    // Literal construction reads every field again, so give it what was read here even when no table changed.
    return changed || mode === 'literal' ? out : part
  }
  return visit(value)
}
