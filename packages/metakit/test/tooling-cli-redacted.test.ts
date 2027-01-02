/**
 * The CLI prints a secret it failed with through the one printer (#902): the
 * marker `safeJsonStringify` writes, never a placeholder of its own, and never
 * the secret.
 */
import { Redacted } from 'effect'
import { describe, expect, it } from 'vitest'
import { REDACTED_MARKER } from '../src/redactedMarker.js'
import { formatCliError } from '../src/toolingCli.js'

const marker = JSON.stringify(REDACTED_MARKER)
const secret = Redacted.make('hunter2')

describe('the CLI prints a secret error with the one marker', () => {
  it.each([
    ['the error is a secret', secret],
    ['its detail is a secret', { _tag: 'LoadError', detail: secret }],
    ['its message is a secret', { _tag: 'LoadError', message: secret }],
  ])('%s', (_, error) => {
    for (const json of [false, true]) {
      const line = formatCliError(error, json)
      expect(line).not.toContain('hunter2')
      expect(line).not.toMatch(/\[redacted\]|<redacted>/i)
      expect(json ? JSON.parse(line).error.message : line).toContain(marker)
    }
  })
})
