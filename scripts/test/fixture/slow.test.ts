// @vitest-environment node
/** What `scripts/test/mutate.test.ts` makes slow, silent or wrong. */
import { beforeAll, expect, test } from 'vitest'
import { answer } from './slow.js'

if (process.env['FIXTURE_HOOK'] !== undefined)
  beforeAll(async () => {
    await answer()
  })

test('answers yes', async () => {
  expect(await answer()).toBe('yes')
})
