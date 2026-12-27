/** What a walk must have met before it may end, by name: how often it has, and how often it must. */
export type Least = Readonly<Record<string, readonly [times: number, least: number]>>

/**
 * The rounds of a drawn walk: `rounds` of them, and then more, one at a time,
 * while something it must meet was met too seldom, to three times as many. A
 * least count beside the number expected is missed by a fair draw now and then,
 * and one far below it says little; here a fair draw only walks on. What is
 * never drawn, or no longer counted, is short at the end too: `short()`, by name.
 *
 * Count what only the thing itself can add to: a count that also grows without
 * it is met with it taken out.
 */
export const walkUntil = (rounds: number, met: () => Least) => {
  const short = (): ReadonlyArray<string> =>
    Object.entries(met()).flatMap(([name, [times, least]]) =>
      times >= least ? [] : [`${name}: ${times} of ${least}`],
    )
  return {
    short,
    *[Symbol.iterator]() {
      for (let round = 0; round < rounds * 3; round++) {
        if (round >= rounds && short().length === 0) return
        yield round
      }
    },
  }
}
