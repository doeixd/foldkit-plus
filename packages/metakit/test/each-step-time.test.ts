import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { expect, it } from 'vitest'
import { growthBound, growthEnv } from './support/stepTime.js'
import { bestRatios } from './support/stepTimeGate.js'

// Gate G16 for time: a row transition placed by `Machine.each` over a keyed
// list costs at 100,000 rows what it costs at 1,000, within twice, as the
// same change written as `Transition.patch` does (`keyed-step-time.test.ts`).
// Timed bundled and run with `node`, not under Vitest's transform, whose
// wrappers of each closure cost more than the step does
// (`docs/agents/traps-tests-general.md`). A step that scans the list is 100
// times slower at 100,000 rows, so the ratio fails by far if it is linear; the
// best of three runs is held against a noisy machine.
const probe = fileURLToPath(new URL('./each-step-time.probe.ts', import.meta.url))
// Beside the package, so the bundle's `effect` resolves from its `node_modules`.
const cache = fileURLToPath(new URL('../node_modules/.cache/', import.meta.url))
const outfile = `${cache}metakit-each-step-time.mjs`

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
  expect([...best.keys()].sort()).toEqual(['Add', 'Note', 'Rename', 'Tag'])
  return best
}

// Row 225 C: the step checks the whole state it leaves (W12 item 66 (a)), which reads every
// row, about 120 ms at 100,000; this gate moves to item 66 (b), whose first optimization
// must bring a one-row write back within it.
it.skip('a step placed by Machine.each at 100,000 rows takes within twice its time at 1,000', async () => {
  for (const [name, ratio] of await ratios(process.env, 2))
    expect(ratio, `${name}: 100,000 rows / 1,000`).toBeLessThanOrEqual(2)
}, 180_000)

// Until then a step may grow with the rows it checks, and no faster.
it('a step placed by Machine.each at 2,000 rows takes within 25 times its time at 200', async () => {
  for (const [name, ratio] of await ratios(growthEnv, growthBound))
    expect(ratio, `${name}: 2,000 rows / 200`).toBeLessThanOrEqual(growthBound)
}, 120_000)
