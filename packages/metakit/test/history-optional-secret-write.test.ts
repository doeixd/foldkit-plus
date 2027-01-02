/**
 * A step that writes a secret whose key may be left out records the marker as
 * that write's whole value, which is read back as a secret with no content. What `History.encode` writes, `History.decode` reads.
 */
import { Effect, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import { SECRET_STAND_IN } from '../src/redactedStandIn.js'

const Secret = Schema.Redacted(Schema.String)
const Account = Schema.Struct({ id: Schema.String, token: Schema.optionalKey(Secret) })
const limits = { maxBytes: 100_000, maxDepth: 40 }

const machine = Machine.make({
  state: Account,
  transitions: {
    SignIn: Transition.make({
      state: Account,
      input: Schema.Struct({ token: Schema.optionalKey(Secret) }),
      apply: $ => [Transition.set($.state.token, $.input.token)],
    }),
  },
})

describe('a written secret whose key may be left out', () => {
  it('is decoded from the marker the encoder writes', () => {
    const begun = Result.getOrThrow(History.recording(machine, { id: 'a' }))
    const { recording } = Result.getOrThrow(
      History.record(begun, { _tag: 'SignIn', input: { token: Redacted.make('t-1') } }),
    )
    const written = Effect.runSync(
      Effect.flatMap(History.finish(recording), h => History.encode(machine, h)),
    )
    expect(written).not.toContain('t-1')
    const back = Effect.runSync(History.decode(machine, written, limits))
    expect(back.entries).toMatchObject([
      { outcome: { writes: [{ kind: 'path', path: ['token'], value: SECRET_STAND_IN }] } },
    ])
  })
})
