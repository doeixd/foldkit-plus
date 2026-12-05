/**
 * Reading and writing a value by its segments, with nothing of a Schema: the
 * storage half of `Path.get` and `Path.set`, which the step calls directly so
 * a page that only steps keeps no reader of a path's Schema (W12 item 41).
 */
import { Option } from 'effect'

/** What evaluation reads of a held value: an `Option`'s value, or null for none. */
export const readable = (value: unknown): unknown =>
  Option.isOption(value) ? Option.getOrNull(value) : value

/**
 * The value at `segments` under `from`, or none where a segment is missing.
 * `logical` reads through an `Option` to its value, or null for a none, as a
 * path built from a Schema does; otherwise storage is read, an `Option` included.
 */
export const readAt = (
  segments: ReadonlyArray<string>,
  from: unknown,
  logical: boolean,
): Option.Option<unknown> => {
  let current = from
  for (const segment of segments) {
    if (logical && Option.isOption(current)) {
      if (Option.isNone(current)) return Option.some(null)
      current = current.value
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return Option.none()
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return Option.some(logical && Option.isOption(current) ? readable(current) : current)
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** `env` with `stored` at `segments` (at least one), copied along the spine; an array stays one. */
export const storeAt = (
  segments: ReadonlyArray<string>,
  env: unknown,
  stored: unknown,
): unknown => {
  const updateAt = (current: unknown, index: number): unknown => {
    const key = segments[index]!
    const base =
      current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const existingChild = Object.hasOwn(base, key) ? base[key] : undefined
    const nextChild = index === segments.length - 1 ? stored : updateAt(existingChild, index + 1)
    // An array stays one: a spread would turn it into an object keyed by index.
    if (Array.isArray(current) && ARRAY_INDEX.test(key) && Number(key) <= current.length) {
      const next: Array<unknown> = [...current]
      next[Number(key)] = nextChild
      return next
    }
    return { ...base, [key]: nextChild }
  }
  return updateAt(env, 0)
}

/** `env` with `value` stored at `segments` (none: `value` is the whole of it), or `env` itself where it holds that value there already. */
export const setAt = <Env>(segments: ReadonlyArray<string>, env: Env, value: unknown): Env =>
  Option.exists(readAt(segments, env, false), held => Object.is(held, value))
    ? env
    : // cast: a write at a place copies `env`'s own shape with one value replaced; at no place it is the value written
      ((segments.length === 0 ? value : storeAt(segments, env, value)) as Env)
