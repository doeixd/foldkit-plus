/**
 * The one marker MetaKit writes where a secret was: in a stored history, a
 * definition's JSON, a report and printed text. It says a value was there and
 * holds nothing of it.
 */

/** The marker's `_id`. */
export const REDACTED_ID = 'metakit/Redacted'

/** Written in place of a `Schema.Redacted` or runtime `Redacted` value. */
export const REDACTED_MARKER: { readonly _id: typeof REDACTED_ID } = Object.freeze({
  _id: REDACTED_ID,
})

/**
 * Whether `value` is the marker as `REDACTED_MARKER` is written: a plain record
 * whose one own key is `_id`, holding `REDACTED_ID`. A record with another key
 * beside it is data that happens to carry the id, never the marker.
 */
export const isRedactedMarker = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return false
  const keys = Reflect.ownKeys(value)
  if (keys.length !== 1 || keys[0] !== '_id') return false
  const id = Object.getOwnPropertyDescriptor(value, '_id')
  return id !== undefined && 'value' in id && id.value === REDACTED_ID
}
