/** What a value holds, part by part, for who looks through a value with no Schema at hand. */
import { Option } from 'effect'
import { heldOption } from './heldOption.js'
import { isHeldList } from './pathStore.js'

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

/** Whether `value` is, or holds at any depth, what `asked` takes. */
export const holdsPart = (
  value: unknown,
  asked: (part: unknown) => boolean,
  seen: Set<unknown> = new Set(),
): boolean => {
  if (asked(value)) return true
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  seen.add(value)
  return partsOf(value).some(([, held]) => holdsPart(held, asked, seen))
}
