/**
 * `Absent` deletes the key a write targets, so only this copy of the package can say it: a
 * decoded value that names the mark is the symbol it is, and another copy's mark is not stored.
 */
import { Option, Result, Schema } from 'effect'
import { expect, it, vi } from 'vitest'

import { Transition } from '../src/index.js'
import { wireValueSchema } from '../src/hostWire.js'

const State = Schema.Struct({ owner: Schema.optionalKey(Schema.Symbol), n: Schema.Int })
const Input = Schema.Struct({ owner: Schema.Symbol })
const ada = Symbol.for('ada')

it('stores a decoded symbol that names the mark, and deletes nothing', () => {
  const own = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.owner, input.owner)],
  })
  const message = Schema.decodeUnknownSync(Schema.toCodecJson(Input))({
    owner: 'Symbol(metakit/Absent)',
  })
  expect(Result.map(Transition.step(own, { owner: ada, n: 1 }, message), out => out.state)).toEqual(
    Result.succeed({ owner: Symbol.for('metakit/Absent'), n: 1 }),
  )
})

it('reads no mark from what a host sent', () => {
  expect(
    Option.isNone(Schema.decodeUnknownOption(wireValueSchema())({ _id: 'metakit/Absent' })),
  ).toBe(true)
})

it('refuses, and does not store, the mark another copy wrote', async () => {
  vi.resetModules()
  const other = await import('../src/index.js')
  expect(other.Transition).not.toBe(Transition)
  const forget = other.Transition.opaque({
    state: State,
    input: Input,
    name: 'Forget',
    reads: () => [],
    writes: $ => [$.state.owner],
    run: state => ({ n: state.n }),
  })
  let out: unknown
  try {
    out = Transition.step(forget as never, { owner: ada, n: 1 } as never, { owner: ada } as never)
  } catch (error) {
    out = String(error)
  }
  // cast: read only when the step gave a Result; a throw leaves its text
  expect(typeof out === 'string' || Result.isFailure(out as never)).toBe(true)
})
