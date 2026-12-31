import type { Alternative, Guide, GuideRef } from './logicalGuide.js'

import type { OwnShape } from './plainOption.js'

/** The storage declaration for a supplied key no admitting member describes.
 * Distinct guides need evidence of agreement, even when both open to null. */
export const supplemental = (
  guide: Guide,
  cases: ReadonlyArray<Alternative>,
  key: string | symbol,
  part?: { readonly value: unknown; readonly shape: OwnShape },
): GuideRef | undefined => {
  let found: GuideRef | undefined
  for (let i = 0; i < cases.length; i++) {
    const at = cases[i]!.at
    const entry = typeof at === 'number' ? guide[at] : undefined
    if (entry?.child === undefined || entry.each !== undefined) continue
    const ref = entry.child(key)
    if (ref === undefined) continue
    const accepts = cases[i]!.accepts
    if (part !== undefined && accepts !== undefined && !accepts(key, part.value, part.shape))
      return 'undecided'
    if (found !== undefined && found !== ref) {
      if (typeof found !== 'number' || typeof ref !== 'number') return 'undecided'
      const inner = guide[found]?.option
      if (inner === undefined || inner !== guide[ref]?.option) return 'undecided'
    }
    found = ref
  }
  return found
}
