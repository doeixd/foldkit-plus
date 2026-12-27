// @vitest-environment node
/** The fixture `scripts/test/mutate.test.ts` mutates; red only when asked. */
import { expect, test } from 'vitest'
import { sum } from './sum.js'

if (process.env['FIXTURE_UNLOADABLE']) throw new Error('the fixture does not load')

test('adds', () => {
  if (process.env['FIXTURE_REJECTS']) void Promise.reject(new Error('the fixture rejects late'))
  expect(sum(1, 2)).toBe(3)
  expect(process.env['FIXTURE_RED']).toBeUndefined()
})
