/**
 * The check that refuses a lone surrogate, which `Text.wellFormed` and
 * `Id.make` both hold, and by whose representation a reader knows text holds
 * none (`isWellFormedText`).
 */
import { Schema, String as Str } from 'effect'
import { WELL_FORMED_ID } from './annotation.js'

export const refusesLoneSurrogate = /* @__PURE__ */ Schema.makeFilter<string>(
  text => (Str.isWellFormed(text) ? undefined : 'text holding a lone surrogate'),
  {
    representation: { id: WELL_FORMED_ID, payload: null },
    expected: 'text without a lone surrogate',
    toJsonSchema: () => [{}, true],
  } as Schema.Annotations.Filter,
)
