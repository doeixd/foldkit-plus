// Captured when MetaKit loads, not from `platform.ts`, which a page keeps off: a step's write
// checks name a value with it after a trap may have swapped a global.
const asJson = JSON.stringify // at load
const asText = String // at load

/** Format an arbitrary value for a refusal, even when its conversion hooks throw. */
export const formatValue = (value: unknown): string => {
  try {
    const json = asJson(value)
    if (json !== undefined) return json
  } catch {
    // BigInts and cycles have no JSON representation.
  }
  try {
    return asText(value) || '<unprintable value>'
  } catch {
    return '<unprintable value>'
  }
}
