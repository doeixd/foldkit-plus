import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { loadedFrom } from './support/loadedSteps.js'
import { printed } from './support/stepReaders.js'

const list = Schema.Array(Schema.Int)
const input = Schema.Struct({ rows: list })
const supplied = { rows: list }

const checkReads = (run: (rows: number[]) => readonly number[]) => {
  let reads = 0
  const source = [1]
  const rows = new Proxy(source, {
    getOwnPropertyDescriptor(target, key) {
      if (key === '0') reads++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  for (const n of [1, 2]) {
    source[0] = n
    const kept = run(rows)
    expect(reads).toBe(n)
    expect(kept).toEqual([n])
    expect(kept === rows).toBe(false)
  }
}

it('a loaded step reads a shared list once per invocation across state, input and supplied', async () => {
  // The bundle profile admits a list in the checks but no write of a list.
  const step = Transition.make({
    state: Schema.Struct({ kept: list, n: Schema.Int }),
    input,
    supplied,
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
  const loaded = Option.getOrThrow(await loadedFrom(step))
  checkReads(
    rows =>
      Result.getOrThrow(Transition.step(loaded, { kept: rows, n: 0 }, { rows }, { rows })).state
        .kept,
  )
})

it('host and printed steps keep one detached value when both other roots write it back', async () => {
  const state = Schema.Struct({ kept: list, fromInput: list, fromSupplied: list })
  const move = Transition.make({
    state,
    input,
    supplied,
    apply: ({ state, input, supplied }) => [
      Transition.set(state.fromInput, input.rows),
      Transition.set(state.fromSupplied, supplied.rows),
    ],
  })
  const compiled = Compile.transition(move)
  for (const step of [compiled, await printed(compiled)]) {
    checkReads(rows => {
      const result = step({ kept: rows, fromInput: [], fromSupplied: [] }, { rows }, { rows })
      if (!result.ok || !Schema.is(state)(result.state)) throw Error('expected the updated state')
      expect(result.state.fromInput).toBe(result.state.kept)
      expect(result.state.fromSupplied).toBe(result.state.kept)
      return result.state.kept
    })
  }
})
