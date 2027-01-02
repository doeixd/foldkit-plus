import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { expect, it } from 'vitest'
import { growthBound, growthEnv } from './support/stepTime.js'
import { bestRatios } from './support/stepTimeGate.js'

// Gate G4: a keyed write costs at 100,000 rows what it costs at 1,000, within
// twice. Timed bundled and run with `node`, not under Vitest's transform, whose
// wrappers of each closure cost more than the step does
// (`docs/agents/traps-tests-general.md`). An array's write is 75 to 150 times
// slower at 100,000 rows, so the ratio fails by far if the write is linear;
// a noisy machine moves it by a little, and the best of three runs is held.
const probe = fileURLToPath(new URL('./keyed-step-time.probe.ts', import.meta.url))
// Beside the package, so the bundle's `effect` resolves from its `node_modules`.
const cache = fileURLToPath(new URL('../node_modules/.cache/', import.meta.url))
const outfile = `${cache}metakit-keyed-step-time.mjs`

const ratios = async (env: NodeJS.ProcessEnv, bound: number) => {
  mkdirSync(cache, { recursive: true })
  await esbuild.build({
    entryPoints: [probe],
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['effect'],
    outfile,
    logLevel: 'silent',
  })
  const best = bestRatios(
    () => JSON.parse(execFileSync('node', [outfile], { encoding: 'utf8', env })),
    bound,
  )
  expect([...best.keys()].sort()).toEqual(['Add', 'Insert', 'Remove', 'SetQty', 'SetStockQty'])
  return best
}

// Row 225 C put a whole check of the state in every step, about 120 ms at 100,000 rows; row
// 229 checks only what the step changed, so the gate holds again.
// One run of the probe takes 70 to 110 s, most of it building the 100,000-row lists, so 120 s
// timed out on a slow CI runner with every ratio near 1 (2026-12-14, row 246); the lowered gate
// already allows 300 s. Rows a step reads again are counted in `written-check-count.test.ts`.
it('a keyed step at 100,000 rows takes within twice its time at 1,000', async () => {
  for (const [name, ratio] of await ratios(process.env, 2))
    expect(ratio, `${name}: 100,000 rows / 1,000`).toBeLessThanOrEqual(2)
}, 300_000)

// Until then a step may grow with the rows it checks, and no faster.
it('a keyed step at 2,000 rows takes within 25 times its time at 200', async () => {
  for (const [name, ratio] of await ratios(growthEnv, growthBound))
    expect(ratio, `${name}: 2,000 rows / 200`).toBeLessThanOrEqual(growthBound)
}, 120_000)
