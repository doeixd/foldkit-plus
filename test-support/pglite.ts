/**
 * Where a test file starts a PGlite, unless in a `beforeAll` or a test that states its limit.
 * Postgres starts on the test's own thread, for seconds, wherever it gets there
 * (docs/agents/traps-tests-general.md): inside a test, or at collection with a
 * test next, that test's limit pays for it.
 */
import { beforeAll, vi } from 'vitest'

/**
 * A PGlite for a file's tests, ready before the first of them, under a limit of
 * its own. Call it at the top level of the file or of a `describe`.
 */
export const startPglite = <Options, Client extends { readonly waitReady: Promise<unknown> }>(
  PGlite: new (options?: Options) => Client,
  options?: Options,
): Client => {
  const client = new PGlite(options)
  beforeAll(() => client.waitReady, 60_000)
  return client
}

/**
 * For a file that starts one Postgres per case, inside its tests and hooks:
 * the starter, taken at the top of the file before any of them is declared,
 * which gives every test and hook declared after it a limit that covers a start.
 */
export const pgliteOnDemand = <Options, Client>(
  PGlite: new (options?: Options) => Client,
): ((options?: Options) => Client) => {
  vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
  return options => new PGlite(options)
}
