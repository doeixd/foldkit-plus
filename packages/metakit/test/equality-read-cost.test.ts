import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { expect, it } from 'vitest'

/**
 * Row 296 (`#904`, M1) cost baseline and scaling gate:
 * measures count, indexed access, pinned lookup, append, replacement,
 * whole-record equality and nested set over keyed lists whose rows hold
 * `Option` and `Set` fields at 1,000, 10,000 and 100,000 rows.
 *
 * Bundled with esbuild and run with `node` (never timed under Vitest's
 * transform; `docs/agents/traps-tests-general.md`). A keyed `arr.count` must
 * stay O(1) and a pinned lookup O(log n), read with a Schema and without one:
 * a read that converts every row turns the 100,000 / 1,000 ratio from ~1–2x to
 * >50x. An append and a replacement asked for as values hold every row, so
 * they read every row of a list the caller made and have no bound here.
 * `list-by-rows.test.ts` counts the rows read, and fails where this one is slow.
 */
const probe = fileURLToPath(new URL('./equality-read-cost.probe.ts', import.meta.url))
const cache = fileURLToPath(new URL('../node_modules/.cache/', import.meta.url))
const outfile = `${cache}metakit-equality-read-cost.mjs`

type Timings = Readonly<Record<string, Readonly<Record<string, number>>>>

const runProbe = async (): Promise<Timings> => {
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
  return JSON.parse(
    // It blocks Vitest's own timeout, so it carries one: a healthy run takes about 20 s.
    execFileSync('node', [outfile], { encoding: 'utf8', timeout: 55_000, killSignal: 'SIGKILL' }),
  ) as Timings
}

const bounds: Readonly<Record<string, number>> = {
  count: 3,
  indexedAccess: 4,
  pinnedLookup: 4,
  nestedSet: 4,
  freeCount: 3,
  freeIndexedAccess: 4,
  freePinnedLookup: 4,
}

it('keyed count stays O(1) and pinned lookup / indexed access stay O(log n) across 1k, 10k and 100k rows', async () => {
  const best = new Map<string, number>()
  let last: Timings = {}
  for (let attempt = 0; attempt < 3; attempt++) {
    last = await runProbe()
    expect(Object.keys(last).sort((a, b) => Number(a) - Number(b))).toEqual([
      '1000',
      '10000',
      '100000',
    ])
    const small = last['1000']!
    const large = last['100000']!
    for (const op of Object.keys(small)) {
      const ratio = large[op]! / small[op]!
      best.set(op, Math.min(best.get(op) ?? Infinity, ratio))
    }
    if (Object.entries(bounds).every(([op, limit]) => (best.get(op) ?? Infinity) <= limit)) break
  }

  console.log('equality-read-cost baseline (µs/op):', JSON.stringify(last))
  console.log(
    'equality-read-cost 100k/1k ratios:',
    JSON.stringify(
      Object.fromEntries([...best.entries()].map(([k, v]) => [k, Number(v.toFixed(2))])),
    ),
  )

  expect(Object.keys(last['1000']!).sort()).toEqual([
    'append',
    'count',
    'freeCount',
    'freeIndexedAccess',
    'freePinnedLookup',
    'indexedAccess',
    'nestedSet',
    'pinnedLookup',
    'replacement',
    'wholeRecordEq',
  ])

  for (const [op, limit] of Object.entries(bounds)) {
    expect(best.get(op), `${op}: 100,000 rows / 1,000 rows`).toBeLessThanOrEqual(limit)
  }
}, 180_000)
