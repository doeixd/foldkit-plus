import { GUIDE_DEPTH, type Alternative, type Guide, type GuideRef } from './logicalGuide.js'
import type { OwnShape } from './plainOption.js'
import { facts, seen, table, type Table } from './platform.js'

// state: a completed comparison of two declarations, held only with their immutable guide
const compared = /* @__PURE__ */ facts<Guide, Table<string, boolean>>()

/** Agreement is about the conversion. Each declaration still checks the stored value itself. */
const agrees = (guide: Guide, left: number, right: number): boolean => {
  let answers = compared.get(guide)
  if (answers === undefined) compared.set(guide, (answers = table()))
  const pair = `${left}:${right}`
  const known = answers.get(pair)
  if (known !== undefined) return known
  // A recursive pair can depend on its enclosing record. Cache only a completed root.
  const asked = seen()
  const same = (a: GuideRef, b: GuideRef, depth: number): boolean => {
    if (a === b) return a !== 'undecided'
    if (typeof a !== 'number' || typeof b !== 'number' || depth >= GUIDE_DEPTH) return false
    const key = `${a}:${b}`
    if (asked.has(key)) return true
    asked.add(key)
    const x = guide[a]!
    const y = guide[b]!
    if (x.option !== undefined) return y.option !== undefined && same(x.option, y.option, depth + 1)
    const names = x.closedNames
    if (names === undefined || names.length !== y.closedNames?.length) return false
    for (let i = 0; i < names.length; i++) {
      const name = names[i]!
      const one = x.child!(name)
      const other = y.child!(name)
      if (one === undefined || other === undefined || !same(one, other, depth + 1)) return false
    }
    return true
  }
  const result = same(left, right, 0)
  answers.set(pair, result)
  return result
}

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
      if (!agrees(guide, found, ref)) return 'undecided'
    }
    found = ref
  }
  return found
}
