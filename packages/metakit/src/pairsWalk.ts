import type { Pair, SettleOptions } from './pairs.js'
import type { WalkOptions } from './temporalWalk.js'
import * as Verdict from './verdict.js'

/** What `Pairs.settle` walks of each pair: the check of a decided pair, the walk of an undecided one. */
export type SettleWalks = Pick<SettleOptions, 'seed' | 'runs' | 'checks'>

/** The seed and runs `Pairs.settle` walks `pair` with. */
export const settleWalk = (options: SettleWalks) => {
  const seed = options.seed ?? 1
  const runs = options.runs ?? 100
  const checks = options.checks ?? 40
  return ({ verdict }: Pair): Required<WalkOptions> => ({
    seed,
    runs: Verdict.isTrue(verdict) ? checks : runs,
  })
}
