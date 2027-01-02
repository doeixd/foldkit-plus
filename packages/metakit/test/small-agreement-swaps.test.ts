/**
 * Equal values may be swapped anywhere (row 319 A, a gate of the equality
 * design's step F): `support/swapLaw.ts` says the law, what it asks and what
 * it leaves out. One test a place, so a place that breaks is named.
 * `pnpm mutate packages/metakit/test/small-agreement-swaps.mutations.ts`.
 */
import { describe, expect, it } from 'vitest'
import { line } from './support/smallAgreement.js'
import { readerNames } from './support/smallEquality.js'
import { askSwaps, swapReaders } from './support/swapLaw.js'
import { pairsAt, swapPlaces } from './support/swapPlaces.js'

describe('a value swapped for an equal one changes no answer', () => {
  it.each(swapPlaces)('$name', { timeout: 120_000 }, async place => {
    expect(pairsAt(place)).toHaveLength(place.pairs)
    if (place.pairs === 0) return
    const { found, answers, gave } = await askSwaps(place)
    for (const half of ['term', 'step']) {
      const apart = found.filter(each => each.reader.startsWith(half))
      expect.soft(apart.slice(0, 3).map(line), `${apart.length} of a ${half}`).toEqual([])
    }
    const silent = swapReaders.filter(reader => (answers.get(reader) ?? 0) === 0)
    expect(new Set(silent)).toEqual(new Set(place.silent))
    // The reference already sees every term. The judge can decline with Unknown.
    for (const name of readerNames) {
      const reader = `term: ${name}`
      if (name !== 'reference' && (answers.get(reader) ?? 0) > 0)
        expect(gave.has(reader), `${reader} saw no sampled refusal`).toBe(true)
    }
  })
})
