/**
 * `Machine.each` places a child's transitions, and seals the obligations of
 * what it places: it takes only ones MetaKit sealed (item 80 (a), High 2 of
 * its confirming review). `Machine.make` refuses an arm that holds others, and
 * `Machine.each` a machine a caller spread by hand to hold one.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
const Table = Schema.Struct({ rows: Arr.keyed(Row, row => row.id) })
const setN = Transition.make({
  state: Row,
  input: Schema.Struct({ n: Schema.Number }),
  apply: ({ state, input }) => [Transition.set(state.n, input.n)],
})
const child = Machine.make({ state: Row, transitions: { SetN: setN } })
const place = (arm: typeof setN) =>
  Machine.each(
    Path.from(Table).rows,
    arm === setN ? child : { ...child, transitions: { SetN: arm } },
  ).transitions.SetN
const refused = 'Machine.each: the machine is not a machine of this copy of MetaKit'

describe('Machine.each takes only obligations MetaKit sealed', () => {
  let ran = 0
  const forgeries: Readonly<Record<string, typeof setN>> = {
    'a copy of keeps': { ...setN, keeps: { ...setN.keeps } },
    'keeps without the check of the row': {
      ...setN,
      keeps: { ...setN.keeps, owners: [], written: Option.none() },
    },
    'an input check of its own': {
      ...setN,
      keeps: { ...setN.keeps, input: Option.some(value => (ran++, Result.succeed(value))) },
    },
    'checks that accept anything': {
      ...setN,
      accepts: { input: [], supplied: [] },
    },
  }

  it('refuses one before it reads what the copy says it owes', () => {
    let read = 0
    const forged = Object.defineProperty({ ...setN }, 'keeps', {
      enumerable: true,
      get: () => (read++, setN.keeps),
    })
    expect(() => place(forged)).toThrow(refused)
    expect(read).toBe(0)
    expect(() => Machine.make({ state: Row, transitions: { SetN: forged } })).toThrow(
      /untrusted or forged/,
    )
    expect(read).toBe(0)
  })

  it.each(Object.entries(forgeries))('refuses %s, and runs none of it', (_, forged) => {
    expect(() => place(forged)).toThrow(refused)
    expect(() => Machine.make({ state: Row, transitions: { SetN: forged } })).toThrow(
      /untrusted or forged/,
    )
    expect(ran).toBe(0)
  })

  it('places the child as it was made, with the check of its row', () => {
    const state = { rows: Schema.decodeUnknownSync(Table)({ rows: [{ id: 'a', n: 1 }] }).rows }
    const placed = place(setN)
    expect(Result.isSuccess(Transition.step(placed, state, { id: 'a', n: 2 }))).toBe(true)
    expect(Result.isFailure(Transition.step(placed, state, { id: 'a', n: 1.5 }))).toBe(true)
  })
})
