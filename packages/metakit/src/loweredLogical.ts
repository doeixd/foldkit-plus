import { logicalReader } from './logicalWalk.js'
import { Refusal, isRefusal } from './loweredRefusal.js'
import type { Guided } from './logicalGuide.js'
import type { EnvReads } from './loweredCopy.js'

// Held whole: a bundler keeps a call whose result is taken apart, on every page.
export const reader = /* @__PURE__ */ logicalReader(
  isRefusal,
  (reason, at, detail) => new Refusal(reason, at, detail),
  undefined,
)

/** A Schema-free terminal, after opening every declared position on the way. */
export const readLogical = (value: unknown, reads?: EnvReads, guide?: Guided): unknown => {
  const result = reader.toLogicalValue(value, 'path', {
    allowNonFinite: true,
    shape: reads?.shape,
    guide: guide === undefined ? undefined : { guide: guide.guide, at: guide.at, opens: true },
  })
  if (isRefusal(result)) throw result
  return result
}
