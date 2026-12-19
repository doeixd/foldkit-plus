/**
 * The check that refuses a lone surrogate, which `Text.wellFormed` and
 * `Id.make` both hold, and by whose representation a reader knows text holds
 * none (a key's admission, `@doeixd/metakit/key`).
 */
import { Schema } from 'effect'
import { WELL_FORMED_ID } from './annotation.js'

/**
 * Whether `text` holds a surrogate not in a pair, read by code unit and
 * compared as text: a step's check runs it, so it calls no string method a
 * caller could replace while the step runs.
 */
const holdsLoneSurrogate = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) {
    const unit = text[at]!
    if (unit < '\ud800' || unit > '\udfff') continue
    const next = text[at + 1]
    if (unit > '\udbff' || next === undefined || next < '\udc00' || next > '\udfff') return true
    at++
  }
  return false
}

export const refusesLoneSurrogate = /* @__PURE__ */ Schema.makeFilter<string>(
  text => (holdsLoneSurrogate(text) ? 'text holding a lone surrogate' : undefined),
  {
    representation: { id: WELL_FORMED_ID, payload: null },
    expected: 'text without a lone surrogate',
    toJsonSchema: () => [{}, true],
  } as Schema.Annotations.Filter,
)
