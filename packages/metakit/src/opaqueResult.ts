/** Only construction of an opaque term needs the view over a caller's environment. */
import { throughView } from './callerView.js'
import { toLogicalValue } from './logicalDomain.js'
import { made } from './made.js'
import type { OpaqueGives } from './nodeTree.js'

type ResultOf<K extends OpaqueGives['kind']> = Extract<OpaqueGives, { kind: K }>

const view: ResultOf<'term'>['view'] = (run, env, foreign, walk, evaluate) =>
  throughView(env, walk, held => toLogicalValue(run(held, foreign, evaluate), 'opaque'))

/** An opaque expression produces a logical value while its view is still live. */
export const termResult: ResultOf<'term'> = /* @__PURE__ */ made('opaque-result', {
  kind: 'term' as const,
  view,
})

/** An opaque write produces a stored value that only a write may take whole. */
export const storedResult: ResultOf<'state'> = /* @__PURE__ */ made('opaque-result', {
  kind: 'state' as const,
})
