/**
 * A value as plain JSON for text and reports, with no Schema: every runtime
 * `Redacted` becomes `REDACTED_MARKER`, an `Option` becomes `T | null`, a
 * `Kit.Ref` its name, a `BigInt` a decimal string, and a cycle `'[Circular]'`.
 * It cannot see a secret held as a plain string; a printer that has the
 * value's Schema scrubs through `valueScrub.ts` instead.
 */
import { Option } from 'effect'
import { hashSetItems, isEffectHashSet, isEffectOption, isEffectRedacted } from './effectValue.js'
import { isRef } from './kitRef.js'
import { REDACTED_MARKER } from './redactedMarker.js'

const sanitizeInner = (value: unknown, active: WeakSet<object>): unknown => {
  if (value === null || value === undefined) return value
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'bigint':
      return value.toString()
    case 'symbol':
    case 'function':
      return String(value)
    default:
      break
  }

  if (isEffectRedacted(value)) return REDACTED_MARKER
  if (isEffectOption(value)) {
    return Option.isSome(value) ? sanitizeInner(value.value, active) : null
  }
  if (isRef(value)) return value.name
  if (value instanceof Date) return value.toISOString()

  const obj = value as object
  if (active.has(obj)) return '[Circular]'
  active.add(obj)
  try {
    if (Array.isArray(obj)) {
      return obj.map(item => {
        const sanitized = sanitizeInner(item, active)
        return sanitized === undefined ? null : sanitized
      })
    }
    if (obj instanceof Set || isEffectHashSet(obj)) {
      const out: Array<unknown> = []
      for (const item of obj instanceof Set ? obj : Array.from(hashSetItems(obj))) {
        const sanitized = sanitizeInner(item, active)
        out.push(sanitized === undefined ? null : sanitized)
      }
      return out
    }
    if (obj instanceof Map) {
      const out: Array<readonly [unknown, unknown]> = []
      for (const [k, v] of obj.entries()) {
        out.push([sanitizeInner(k, active), sanitizeInner(v, active)])
      }
      return out
    }
    const record: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      const sanitized = sanitizeInner(v, active)
      if (sanitized !== undefined) record[k] = sanitized
    }
    return record
  } finally {
    active.delete(obj)
  }
}

/**
 * Recursively sanitize an arbitrary value for safe JSON/text output:
 * scrubs runtime `Redacted` values to `{ _id: 'metakit/Redacted' }`, encodes
 * `Option` as `T | null`, `Kit.Ref` as `ref.name`, `BigInt` as decimal string,
 * and replaces circular references with `'[Circular]'`.
 */
export const sanitizeForJson = (value: unknown): unknown => sanitizeInner(value, new WeakSet())

/** Serialize `value` to JSON exclusively through `sanitizeForJson`. */
export const safeJsonStringify = (value: unknown, indent = 2): string =>
  JSON.stringify(sanitizeForJson(value), null, indent)
