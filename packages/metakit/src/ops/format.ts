import { asJson, asText } from '../platform.js'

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
