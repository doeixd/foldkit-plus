/** `RemoteServer.report` reports what it is given: a value that spells a `Cause` is a failure like any other. */
import { Cause, Effect, Schema } from 'effect'
import { Diagnostics } from 'foldkit-surface'
import { expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))
const reportedOf = async (cause: unknown) => {
  const collected = Diagnostics.collect()
  await Effect.runPromise(
    RemoteServer.report('a job', cause).pipe(
      Effect.provideService(Diagnostics.Reporter, collected.report),
    ),
  )
  return collected.reported
}

it.each(['{"~effect/Cause":"~effect/Cause","why":"down"}', '{"~effect/Cause":"x","reasons":[]}'])(
  'reports decoded data as the failure: %s',
  async text => {
    const failure = parse(text)
    expect(await reportedOf(failure)).toEqual([
      expect.objectContaining({ _tag: 'ServerDefect', cause: Cause.fail(failure) }),
    ])
  },
)

it('reports a Cause as it is', async () => {
  const cause = Cause.die(new Error('broken'))
  expect(await reportedOf(cause)).toEqual([expect.objectContaining({ cause })])
})
