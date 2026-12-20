/**
 * Rows a relation attaches to a row are handed to a read, not stored in the
 * row. `Relation.withRows` puts them under the relation's own symbol; a
 * relation decoded from the wire, or a legacy one, reads them under a `<name`
 * segment. Neither key is one the row's Schema declares, so a write of the
 * row whole leaves both out, as it leaves out any undeclared key, in the
 * reference step, the compiled step and a machine's dispatch. A write that
 * does not replace the row (one of its fields) leaves its keys as they were.
 * `pnpm mutate packages/metakit/test/relation-rows-written.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'

const Line = Schema.Struct({ id: Schema.Int, order: Schema.Int, qty: Schema.Int })
const Order = Schema.Struct({ id: Schema.Int, total: Schema.Int })
const State = Schema.Struct({ a: Order, b: Order })
const Lines = Relation.define({
  name: 'lines',
  from: Line,
  to: Order,
  by: line => line.order,
  key: order => order.id,
})

const rows = [{ id: 9, order: 1, qty: 2 }]
/** Each way a row holds related rows: the relation's symbol, and the `<name` segment. */
const attached = {
  symbol: Relation.withRows({ id: 1, total: 0 }, Lines, rows),
  segment: { id: 1, total: 0, '<lines': { rows, whole: true } },
}

const copy = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, state.b)],
})
const retotal = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.b.total, 5)],
})
const machine = Machine.make({ state: State, transitions: { Copy: copy } })

/** Every own key of `row`, names and symbols, as text. */
const keysOf = (row: object): ReadonlyArray<string> => Reflect.ownKeys(row).map(String).sort()

describe('a row written whole stores no related rows', () => {
  for (const [kind, b] of Object.entries(attached)) {
    const start = { a: { id: 2, total: 0 }, b }

    it(`under the ${kind}: the step, the compiled step and dispatch leave them out`, () => {
      const stepped = Transition.step(copy, start, {})
      expect(Result.isSuccess(stepped)).toBe(true)
      if (Result.isSuccess(stepped))
        expect(keysOf(stepped.success.state.a)).toEqual(['id', 'total'])

      const compiled = Compile.transition(copy)(start, {})
      expect(compiled.ok).toBe(true)
      if (compiled.ok) expect(keysOf(compiled.state.a)).toEqual(['id', 'total'])

      const dispatched = Machine.dispatch(machine, start, { _tag: 'Copy', input: {} })
      expect(Result.isSuccess(dispatched)).toBe(true)
      if (Result.isSuccess(dispatched))
        expect(keysOf(dispatched.success.state.a)).toEqual(['id', 'total'])
    })

    it(`under the ${kind}: a write of one field keeps them`, () => {
      const stepped = Transition.step(retotal, start, {})
      expect(Result.isSuccess(stepped)).toBe(true)
      if (Result.isSuccess(stepped)) expect(keysOf(stepped.success.state.b)).toEqual(keysOf(b))
    })
  }

  it('a symbol the Schema declares is stored', () => {
    const tagged = Symbol('tagged')
    const Tagged = Schema.Struct({ id: Schema.Int, [tagged]: Schema.Int })
    const Pair = Schema.Struct({ a: Tagged, b: Tagged })
    const copyTagged = Transition.make({
      state: Pair,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, state.b)],
    })
    const stepped = Transition.step(
      copyTagged,
      { a: { id: 0, [tagged]: 0 }, b: { id: 1, [tagged]: 1 } },
      {},
    )
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) expect(stepped.success.state.a[tagged]).toBe(1)
  })
})
