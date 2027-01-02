/**
 * The sample a capped mutant run keeps. Keeping the first N in generation order
 * scores one arm and one kind only, so a cap draws instead: round-robin over the
 * strata (arm and kind), each stratum in a seeded random order. The same seed
 * and the same mutants give the same sample, and a cap of at least the number
 * of strata keeps every stratum.
 */
import { generator } from './temporalWalk.js'

/** Mutants a generator builds before sampling, so a cap bounds what is kept, not the work of finding them. */
export const GENERATION_CEILING = 4096

/** The seed a capped run draws with when the caller gives none. */
export const DEFAULT_SAMPLE_SEED = 1

const shuffle = <T>(items: Array<T>, next: () => number): Array<T> => {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[items[i], items[j]] = [items[j]!, items[i]!]
  }
  return items
}

/** At most `cap` of `items`, spread over the strata `stratum` names, in their original order. */
export const sampleCapped = <T>(
  items: ReadonlyArray<T>,
  cap: number,
  seed: number,
  stratum: (item: T) => string,
): ReadonlyArray<T> => {
  if (items.length <= cap) return items
  const next = generator(seed)
  const strata = new Map<string, Array<number>>()
  items.forEach((item, index) => {
    const key = stratum(item)
    const members = strata.get(key)
    if (members === undefined) strata.set(key, [index])
    else members.push(index)
  })
  const queues = shuffle([...strata.values()], next).map(members => shuffle(members, next))
  const kept = new Set<number>()
  for (let round = 0; kept.size < cap; round++) {
    let drew = false
    for (const queue of queues) {
      if (kept.size >= cap) break
      const index = queue[round]
      if (index === undefined) continue
      kept.add(index)
      drew = true
    }
    if (!drew) break
  }
  return items.filter((_, index) => kept.has(index))
}
