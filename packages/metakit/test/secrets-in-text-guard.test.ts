/**
 * A history whose codecs were wrong, each the one Effect makes, which writes a
 * secret in the clear: every write of one is refused with its place.
 *
 * `pnpm mutate packages/metakit/test/secrets-in-text.mutations.ts`.
 */
import { Effect, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { expect, it, vi } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as History from '@doeixd/metakit/history'
import { closedCodec } from '../src/historyHidden.js'

vi.mock('../src/historyHidden.js', async original => {
  const real = await original<typeof import('../src/historyHidden.js')>()
  return { ...real, closedCodec: vi.fn(real.closedCodec) }
})
vi.mock('../src/historyRedact.js', async original => ({
  ...(await original<typeof import('../src/historyRedact.js')>()),
  buildHistoryValueCodec: ({ ast }: Schema.Top) =>
    Result.succeed(closedCodec(SchemaAST.toType(ast), SchemaAST.toType(ast), false)),
}))

const Pin = Schema.Option(Schema.Redacted(Schema.String))
const pin = Option.some(Redacted.make('S3NTINEL'))
const State = Schema.Struct({ rows: Schema.Array(Schema.Struct({ pin: Pin })) })
const M = Machine.make({
  state: State,
  transitions: {
    Go: Transition.make({ state: State, input: Schema.Struct({ pin: Pin }), apply: () => [] }),
  },
})

it('is a codec every value of a history is written with', async () => {
  const real =
    await vi.importActual<typeof import('../src/historyRedact.js')>('../src/historyRedact.js')
  vi.mocked(closedCodec).mockClear()
  real.buildHistoryValueCodec(State, 'state')
  real.getWriteValueCodec(State.ast, 'absent')
  expect(closedCodec).toHaveBeenCalledTimes(2)
})

it.each([
  [
    'a start',
    { rows: [{ pin }] },
    Option.none(),
    'start: a secret would not be hidden at rows.0.pin.value',
  ],
  ['a command', { rows: [] }, pin, 'command input: a secret would not be hidden at pin.value'],
])('%s is refused by the place of the secret', async (_, start, given, detail) => {
  const { recording } = Result.getOrThrow(
    Result.flatMap(History.recording(M, start), begun =>
      History.record(begun, { _tag: 'Go', input: { pin: given } }),
    ),
  )
  const failed = await Effect.runPromise(
    Effect.flip(Effect.flatMap(History.finish(recording), history => History.encode(M, history))),
  )
  expect(failed).toMatchObject({
    _tag: 'HistoryEncodeError',
    detail,
  })
  expect(JSON.stringify(failed)).not.toContain('S3NTINEL')
})
