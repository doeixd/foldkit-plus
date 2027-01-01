/**
 * One way to copy an object with something changed or added, so no copy leaves
 * out what it does not name. A leaf that records nothing: a copy of a value
 * MetaKit made is recorded, where it is, by the module of that kind.
 */
import { apply, create, define, descriptorOf, freeze, ownKeys, protoOf } from './platform.js'

/** Puts every own property of `from` on `copy`: what a getter gives, asked for once, as a value. */
const put = (copy: object, from: object): void => {
  const keys = ownKeys(from)
  for (let at = 0; at < keys.length; at++) {
    const own = descriptorOf(from, keys[at]!)!
    const value: unknown = own.get === undefined ? own.value : apply(own.get, from, [])
    define(copy, keys[at]!, { value, enumerable: own.enumerable === true, configurable: true })
  }
}

/**
 * A copy of `original`, not frozen yet for `made` to record and freeze, with the properties of `changes` in it or in
 * place of its own: its prototype unless a rewrite supplies another, and every own property of both, hidden and
 * symbol ones too. What a getter gives is asked for once and kept, so the
 * copy answers the same each time.
 */
export const openCopy = <T extends object, N extends object>(original: T, changes: N): T & N =>
  merge(original, original, changes)

/** A rewrite keeps the original's metadata but takes its behavior from the replacement. */
export const openReplacement = <T extends object>(original: T, replacement: T): T =>
  merge(replacement, original, replacement)

const merge = <T extends object, N extends object>(
  source: object,
  original: T,
  changes: N,
): T & N => {
  const copy: object = create(protoOf(source))
  put(copy, original)
  put(copy, changes)
  // cast: the copy holds every property of both
  return copy as T & N
}

/** The same, frozen: a copy no kind is recorded of. */
export const copied = <T extends object, N extends object>(original: T, changes: N): T & N =>
  freeze(openCopy(original, changes))
