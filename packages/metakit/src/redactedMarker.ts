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
