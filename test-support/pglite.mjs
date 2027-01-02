/**
 * Where a test file starts a PGlite, unless in a `beforeAll` or a test that
 * states its limit. Postgres starts on the test's own thread, for seconds,
 * wherever it gets there (docs/agents/traps-tests-general.md): inside a test,
 * or at collection with a test next, that test's limit pays for it.
 *
 * A module and its declarations, as `focusLoss.mjs` is: a `.ts` file here is in
 * no project's file list, and `tsc -b` refuses one that imports it.
 */
import { beforeAll, vi } from 'vitest'

export const startPglite = (PGlite, options) => {
  const client = new PGlite(options)
  beforeAll(() => client.waitReady, 60_000)
  return client
}

export const pgliteOnDemand = PGlite => {
  vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
  return options => new PGlite(options)
}
