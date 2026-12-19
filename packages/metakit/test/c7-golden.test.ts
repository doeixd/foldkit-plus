/**
 * W4 step C7: the golden hashes. Every definition of `fixtures/golden.ts`
 * hashed again and compared with `fixtures/golden-hashes.ts`; the fixture's
 * header says how to change the canonical form on purpose.
 * `UPDATE_GOLDEN=1` writes the file and still compares with the old one: format
 * it and run again.
 */
import { writeFileSync } from 'node:fs'
import { Effect } from 'effect'
import { expect, it } from 'vitest'
import { goldens, type Golden } from './fixtures/golden.js'
import { goldenHashes } from './fixtures/golden-hashes.js'

it('recomputes every golden hash', async () => {
  const actual: Record<string, Golden> = {}
  for (const [name, hashes] of goldens) actual[name] = await Effect.runPromise(hashes)
  expect(Object.keys(actual)).toHaveLength(goldens.length)
  if (process.env['UPDATE_GOLDEN']) {
    writeFileSync(
      new URL('./fixtures/golden-hashes.ts', import.meta.url),
      [
        '// Written by `UPDATE_GOLDEN=1` (c7-golden.test.ts); read `golden.ts` before changing it.',
        "import type { Golden } from './golden.js'",
        '',
        `export const goldenHashes: Readonly<Record<string, Golden>> = ${JSON.stringify(actual, null, 2)}`,
        '',
      ].join('\n'),
    )
  }
  expect(actual).toEqual(goldenHashes)
})
