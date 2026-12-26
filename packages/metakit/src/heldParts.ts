/** What a value holds, part by part, for who looks through a value with no Schema at hand. */
import { Option } from 'effect'
import { heldOption } from './heldOption.js'
import { isHeldList } from './pathStore.js'
import { isPlainObject } from './platform.js'

type Part = readonly [key: string | symbol, held: unknown]

/** The parts of a value, or of what was written for it, by the keys both have them at. */
export const partsOf = (value: object): ReadonlyArray<Part> => {
  const listed = (items: ReadonlyArray<unknown>) =>
    items.map((item, index): Part => [`${index}`, item])
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.match(option.value, {
      onNone: () => [],
      onSome: held => [['value', held] as const],
    })
  }
  if (Array.isArray(value)) return listed(value)
  if (isHeldList(value)) return listed(value.toArray())
  if (value instanceof Map || value instanceof Set) return listed([...value])
  if (ArrayBuffer.isView(value)) return []
  return Reflect.ownKeys(value).map((key): Part => [key, Reflect.get(value, key)])
}

/**
 * Whether `value` is, or holds at any depth, what `asked` takes. Every write that is replayed
 * is asked, so nothing is made for a list or a plain record; the parts of any other are `partsOf`'s.
 */
export const holdsPart = (value: unknown, asked: (part: unknown) => boolean): boolean => {
  // Only one that holds an object can be met again under itself.
  const seen = new Set<object>()
  const within = (part: unknown, holder: object): boolean => {
    if (typeof part !== 'object' || part === null) return asked(part)
    seen.add(holder)
    return holds(part)
  }
  const holds = (value: object): boolean => {
    if (asked(value)) return true
    if (seen.has(value)) return false
    if (Array.isArray(value)) {
      for (const item of value) if (within(item, value)) return true
      return false
    }
    if (isPlainObject(value)) {
      for (const key of Reflect.ownKeys(value)) {
        if (within(Reflect.get(value, key), value)) return true
      }
      return false
    }
    return partsOf(value).some(([, held]) => within(held, value))
  }
  return typeof value === 'object' && value !== null ? holds(value) : asked(value)
}
