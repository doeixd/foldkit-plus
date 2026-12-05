import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { expect, it } from 'vitest'

// W12 item 13: a lowered step's keyed write costs at 100,000 rows what it costs
// at 1,000, within twice, as `Transition.step`'s does (`keyed-step-time.test.ts`).
// The printed step is imported from a file with the runtime bundled beside it,
// as a page runs it, and timed with `node`, not under Vitest's transform. A list
// held as an array is 10 to 300 times slower at 100,000 rows, so a linear write
// fails by far; the best of three runs is held against a noisy machine.
const probe = fileURLToPath(new URL('./lowered-step-time.probe.ts', import.meta.url))
const runtime = fileURLToPath(new URL('../src/lowered.ts', import.meta.url))
// Beside the package, so the bundle's `effect` resolves from its `node_modules`.
const cache = fileURLToPath(new URL('../node_modules/.cache/', import.meta.url))
const probeFile = `${cache}metakit-lowered-step-time.mjs`
const runtimeFile = `${cache}metakit-lowered-runtime.mjs`

type Times = Readonly<
  Record<'lowered' | 'interpreted', Record<'1000' | '100000', Readonly<Record<string, number>>>>
>

it('a lowered keyed step at 100,000 rows takes within twice its time at 1,000', async () => {
  mkdirSync(cache, { recursive: true })
  const common = { bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' } as const
  await esbuild.build({ ...common, entryPoints: [runtime], outfile: runtimeFile })
  await esbuild.build({ ...common, entryPoints: [probe], external: ['effect'], outfile: probeFile })
  const ratios = new Map<string, number>()
  for (let run = 0; run < 3; run++) {
    const times: Times = JSON.parse(
      execFileSync('node', [probeFile, runtimeFile, cache], { encoding: 'utf8' }),
    )
    if (process.env['LOWERED_STEP_TIME'] !== undefined) console.log(JSON.stringify(times))
    for (const [name, small] of Object.entries(times.lowered['1000'])) {
      const ratio = times.lowered['100000'][name]! / small
      ratios.set(name, Math.min(ratios.get(name) ?? Infinity, ratio))
    }
    if ([...ratios.values()].every(ratio => ratio <= 2)) break
  }
  expect([...ratios.keys()].sort()).toEqual([
    'insert repeated from one state',
    'inserts walking forward',
    'patch at a key',
  ])
  for (const [name, ratio] of ratios)
    expect(ratio, `${name}: 100,000 rows / 1,000`).toBeLessThanOrEqual(2)
}, 300_000)
