// @vitest-environment node
/** The fixture `scripts/test/mutate.test.ts` mutates; red only when asked. */
import { expect, test } from 'vitest'

if (process.env['FIXTURE_UNLOADABLE']) throw new Error('the fixture does not load')

/** Ends the run this test is of, as a time limit around the runner does. */
const cut = process.env['FIXTURE_CUT']
if (cut === 'always' || (cut === 'mutated' && process.env['FOLDKIT_MUTATION'] !== undefined))
  process.kill(process.ppid, 'SIGKILL')

const { sum } = await import('./sum.js')

test('adds', () => {
  if (process.env['FIXTURE_REJECTS']) void Promise.reject(new Error('the fixture rejects late'))
  expect(sum(1, 2)).toBe(3)
  expect(process.env['FIXTURE_RED']).toBeUndefined()
})
