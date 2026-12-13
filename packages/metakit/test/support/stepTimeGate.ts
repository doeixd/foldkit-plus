/**
 * The best of three runs of a step-time probe: each case's time at the larger
 * size over its time at the smaller, stopping once every ratio is within
 * `bound`. `run` runs the probe once and gives each size's times by case.
 */
export const bestRatios = (
  run: () => Readonly<Record<string, Readonly<Record<string, number>>>>,
  bound: number,
): ReadonlyMap<string, number> => {
  const best = new Map<string, number>()
  for (let attempt = 0; attempt < 3; attempt++) {
    const times = run()
    const [small, large] = Object.keys(times).sort((a, b) => Number(a) - Number(b))
    for (const [name, time] of Object.entries(times[small!]!)) {
      best.set(name, Math.min(best.get(name) ?? Infinity, times[large!]![name]! / time))
    }
    if ([...best.values()].every(ratio => ratio <= bound)) break
  }
  return best
}
