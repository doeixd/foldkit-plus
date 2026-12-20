/**
 * The check that refuses a lone surrogate, which `Text.wellFormed` and
 * `Id.make` both hold, and by whose representation a reader knows text holds
 * none (a key's admission, `@doeixd/metakit/key`).
 */
import { Schema } from 'effect'
import { holdsLoneSurrogate } from '../portable.js'
import { WELL_FORMED_ID } from './annotation.js'

export const refusesLoneSurrogate = /* @__PURE__ */ Schema.makeFilter<string>(
  text => (holdsLoneSurrogate(text) ? 'text holding a lone surrogate' : undefined),
  {
    representation: { id: WELL_FORMED_ID, payload: null },
    expected: 'text without a lone surrogate',
    toJsonSchema: () => [{}, true],
  } as Schema.Annotations.Filter,
)
