/**
 * The sizes a step-time probe runs. By default the scale gate's (1,000 and
 * 100,000 rows); with `STEP_TIME=growth`, the growth gate's (200 and 2,000
 * rows, in few rounds), which a step that checks every row finishes in
 * seconds. Read by the probes, which `node` runs bundled.
 */
export const growth = process.env['STEP_TIME'] === 'growth'

export const sizes: readonly [number, number] = growth ? [200, 2_000] : [1_000, 100_000]

/** The growth gate's rounds: steps run to warm up, then rounds of steps each timed as one. */
export const growthRounds = { warm: 50, count: 9, steps: 20 } as const

/** The environment that runs a probe at the growth gate's sizes. */
export const growthEnv = { ...process.env, STEP_TIME: 'growth' }

/**
 * The growth gate's bound: 2,000 rows within 25 times 200. A step that checks
 * every row grows about tenfold; one that grows with the square of the rows
 * grows a hundredfold.
 */
export const growthBound = 25
