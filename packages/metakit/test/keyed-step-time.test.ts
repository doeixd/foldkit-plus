import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { expect, it } from 'vitest'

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

type Times = Readonly<Record<'1000' | '100000', Readonly<Record<string, number>>>>

it('a keyed step at 100,000 rows takes within twice its time at 1,000', async () => {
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
  const ratios = new Map<string, number>()
  for (let run = 0; run < 3; run++) {
    const times: Times = JSON.parse(execFileSync('node', [outfile], { encoding: 'utf8' }))
    for (const [name, small] of Object.entries(times['1000'])) {
      const ratio = times['100000'][name]! / small
      ratios.set(name, Math.min(ratios.get(name) ?? Infinity, ratio))
    }
    if ([...ratios.values()].every(ratio => ratio <= 2)) break
  }
  expect([...ratios.keys()].sort()).toEqual(['Add', 'Insert', 'Remove', 'SetQty', 'SetStockQty'])
  for (const [name, ratio] of ratios)
    expect(ratio, `${name}: 100,000 rows / 1,000`).toBeLessThanOrEqual(2)
}, 120_000)
