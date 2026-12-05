/**
 * The performance budgets' readings, for `scripts/perf-summary.mjs` (#425).
 * With `PERF_REPORT=<file>` set, each budget test appends its readings to the
 * file as JSON lines, passing or not: a miss is when the numbers matter. With
 * it unset nothing is written.
 */
import { appendFileSync } from 'node:fs'

/** @param {Record<string, unknown>} entry */
export const record = entry => {
  const file = process.env.PERF_REPORT
  if (file !== undefined && file !== '') appendFileSync(file, `${JSON.stringify(entry)}\n`)
}

/**
 * The one switch for every example and demo budget (size, CPU, HTML): they
 * report only, until MetaKit UI is built (maintainer's decision, 2026-12-05;
 * the demos are to be ripped out of Foldkit later). A reading over its ceiling
 * prints a warning and passes. `EXAMPLE_BUDGETS=enforce` restores failing.
 * Architecture guards (a start chunk that keeps no MetaKit module, the
 * MetaKit budgets, the package tree-shaking tests) do not use this: they
 * stay enforced. Keep bundle size and tree shaking in mind as you build.
 */
export const enforcingBudgets = () => process.env.EXAMPLE_BUDGETS === 'enforce'

/**
 * Holds `reading` to `ceiling`. Enforcing, a reading over the ceiling, or under
 * 90% of it (a stale ceiling, unless `stale: false`), throws with `report`.
 * Report-only, a reading over the ceiling prints a warning and returns.
 *
 * @param {{ name: string, reading: number, ceiling: number, report?: string, unit?: string, stale?: boolean }} budget
 */
export const holdBudget = ({
  name,
  reading,
  ceiling,
  report = '',
  unit = 'bytes',
  stale = true,
}) => {
  const summary = `${name}: ${reading} ${unit} against a ceiling of ${ceiling}`
  const detail = report === '' ? '' : `\n${report}`
  if (reading > ceiling) {
    if (enforcingBudgets()) throw new Error(`${summary}${detail}`)
    console.warn(`over budget (report-only until MetaKit UI) ${summary}${detail}`)
  } else if (stale && enforcingBudgets() && reading <= ceiling * 0.9) {
    // A drop of more than 10% means the ceiling is stale: lower it.
    throw new Error(`${summary}: more than 10% under it, lower the ceiling${detail}`)
  }
}

/**
 * Reads `routes` through `Cpu.budget` with no limit, records every reading,
 * then, over the budget, fails as `Cpu.budget` does (so a miss is reported
 * with its numbers) or, report-only (`holdBudget`), warns with the same text.
 */
export const cpuBudget = async (suite, budget, meter, config) => {
  const readings = await budget(meter, {
    ...config,
    warm: Number.POSITIVE_INFINITY,
    cold: undefined,
  })
  for (const reading of readings)
    record({
      kind: 'cpu',
      suite,
      route: reading.route,
      warm: reading.warm,
      cold: reading.cold,
      warmBudget: config.warm,
      coldBudget: config.cold ?? null,
    })
  const over = readings.filter(
    reading =>
      reading.warm > config.warm || (config.cold !== undefined && reading.cold > config.cold),
  )
  if (over.length > 0) {
    const text =
      `Over the CPU budget (warm ${config.warm} ms${config.cold === undefined ? '' : `, cold ${config.cold} ms`}): ` +
      over.map(reading => reading.route).join(', ') +
      '\n' +
      readings
        .map(
          reading =>
            `  ${reading.route}: cold ${reading.cold.toFixed(2)} ms, warm ${reading.warm.toFixed(2)} ms`,
        )
        .join('\n')
    if (enforcingBudgets()) throw new Error(text)
    console.warn(`over budget (report-only until MetaKit UI) ${suite}: ${text}`)
  }
  return readings
}
