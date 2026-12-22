/** The one canonical order over expression values, which every set and sorted reader uses, and the sameness it implies. */
import { Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import { isPlainObject } from './plain.js'

/** -1, 0 or 1 as `a` is before, at or after `b` by Unicode code point (not UTF-16 code unit). */
export const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = a.codePointAt(i)
    const y = b.codePointAt(j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

const canonicalRank = (value: unknown): number => {
  if (value === null) return 0
  const kind = typeof value
  if (kind === 'boolean') return 1
  if (kind === 'number') return 2
  if (kind === 'string') return 3
  if (Array.isArray(value)) return 4
  if (isPlainObject(value)) return 5
  if (value instanceof Date) return 6
  if (isEffectOption(value)) return 7
  return 8
}

/**
 * Total canonical ordering over expression values: `null`, booleans
 * (`false < true`), numbers (ascending, `-0 === 0`, `NaN` last), strings by
 * Unicode code point, arrays lexicographically, plain objects by sorted
 * own keys then values, `Date` by epoch millis, and `Option` (`None < Some(v)`
 * ordered recursively by `v`). Shared by every set canonicalizer so `Sets.of`,
 * `Sets.*`, `arr.include`/`exclude`, and `heldForms` agree identically.
 */
export const compareCanonical = (a: unknown, b: unknown): number => compareValues(a, b)

interface Comparison {
  readonly left: object
  readonly right: object
  readonly parent: Comparison | undefined
}

const compareValues = (a: unknown, b: unknown, parent?: Comparison): number => {
  if (a === b) return 0
  const rankDiff = canonicalRank(a) - canonicalRank(b)
  if (rankDiff !== 0) return rankDiff
  if (a === null) return 0
  if (typeof a === 'boolean') return a ? 1 : -1
  if (typeof a === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return a < (b as number) ? -1 : 1
  }
  if (typeof a === 'string') return byCodePoint(a, b as string)
  if (a instanceof Date && b instanceof Date) return compareValues(a.getTime(), b.getTime())
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return 0
  }
  if (isEffectOption(a) && isEffectOption(b)) {
    if (Option.isNone(a)) return Option.isNone(b) ? 0 : -1
    if (Option.isNone(b)) return 1
    return compareValues(a.value, b.value, { left: a, right: b, parent })
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const comparison = { left: a, right: b, parent }
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i++) {
      const diff = compareValues(a[i], b[i], comparison)
      if (diff !== 0) return diff
    }
    return Math.sign(a.length - b.length)
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const comparison = { left: a, right: b, parent }
    const ka = Object.keys(a).sort(byCodePoint)
    const kb = Object.keys(b).sort(byCodePoint)
    const len = Math.min(ka.length, kb.length)
    for (let i = 0; i < len; i++) {
      const keyDiff = byCodePoint(ka[i]!, kb[i]!)
      if (keyDiff !== 0) return keyDiff
      const valDiff = compareValues(a[ka[i]!], b[kb[i]!], comparison)
      if (valDiff !== 0) return valDiff
    }
    return Math.sign(ka.length - kb.length)
  }
  return 0
}

const sameCanonical = (a: unknown, b: unknown, parent?: Comparison): boolean => {
  if (a === b) return true
  const rank = canonicalRank(a)
  if (rank !== canonicalRank(b)) return false
  if (rank === 0) return true
  if (rank === 1 || rank === 3) return false
  if (rank === 2) return Number.isNaN(a) && Number.isNaN(b)
  if (rank === 6) {
    const ta = (a as Date).getTime()
    const tb = (b as Date).getTime()
    return ta === tb || (Number.isNaN(ta) && Number.isNaN(tb))
  }
  if (rank === 8) return Object.is(a, b)
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return true
  }
  if (isEffectOption(a) && isEffectOption(b)) {
    if (Option.isNone(a)) return Option.isNone(b)
    if (Option.isNone(b)) return false
    return sameCanonical(a.value, b.value, { left: a, right: b, parent })
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    const comparison = { left: a, right: b, parent }
    for (let i = 0; i < a.length; i++) {
      if (!sameCanonical(a[i], b[i], comparison)) return false
    }
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    const comparison = { left: a, right: b, parent }
    for (const key of ka) {
      if (!Object.hasOwn(b, key) || !sameCanonical(a[key], b[key], comparison)) return false
    }
    return true
  }
  return Object.is(a, b)
}

/** Sort and deduplicate `items` under `compareCanonical`: the single canonical set form across all readers. */
export const canonicalizeSet = <T>(items: ReadonlyArray<T>): ReadonlyArray<T> => {
  if (items.length <= 1) return [...items]
  const sorted = [...items].sort(compareCanonical)
  const out: Array<T> = [sorted[0]!]
  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i]!
    let duplicate = false
    for (let j = out.length - 1; j >= 0 && compareValues(item, out[j]) === 0; j--) {
      if (sameCanonical(item, out[j])) {
        duplicate = true
        break
      }
    }
    if (!duplicate) out.push(item)
  }
  return out
}
