import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Num, Ord, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { unchecked } from './support/unchecked.js'

// Gate G1: a write of one row by its key reads no other row, not even its key, as it evaluates.
// The step's whole check (W12 item 66 (a)) reads every row, which row 225 C moves to part (b):
// the reads are counted on the step without it (`unchecked`), on rows each behind a counting proxy.
const Line = Schema.Struct({
  id: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  stock: Schema.Int,
})
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ lines: Lines })
const ById = Schema.Struct({ id: Schema.String })

const SetQty = Transition.make({
  state: State,
  input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
  ],
})
// The cart's Add: its guard is an `any` whose first conjunct pins the key.
const Add = Transition.make({
  state: State,
  input: ById,
  when: ({ state, input }) =>
    Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
  ],
})
// A guard that pins the key with the input on the left.
const Restock = Transition.make({
  state: State,
  input: ById,
  when: ({ state, input }) => Arr.any(state.lines, row => Eq.is(input.id, row.id)),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: row.stock })),
  ],
})
const Remove = Transition.make({
  state: State,
  input: ById,
  apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
})
const Insert = Transition.make({
  state: State,
  input: Line,
  apply: ({ state, input }) => [Transition.insert(state.lines, input)],
})

/** Rows behind a proxy that counts, by the row's index, every read of a field (a getter would be refused unrun). */
const counted = (n: number) => {
  const reads = new Map<number, number>()
  const rows = Array.from({ length: n }, (_, i): typeof Line.Type => {
    const read = () => void reads.set(i, (reads.get(i) ?? 0) + 1)
    return new Proxy(
      { id: `id${i}`, price: 3, qty: 1 + (i % 50), stock: 100 },
      {
        get: (row, key, receiver) => (read(), Reflect.get(row, key, receiver)),
        has: (row, key) => (read(), Reflect.has(row, key)),
        getOwnPropertyDescriptor: (row, key) => (
          read(),
          Reflect.getOwnPropertyDescriptor(row, key)
        ),
      },
    )
  })
  const state = { lines: Keyed.make(Lines, rows) }
  reads.clear()
  return { state, reads }
}

describe('a keyed write reads one row (gate G1)', () => {
  const n = 2_000
  const pinned = n >> 1

  type Counted = ReturnType<typeof counted>
  const id = `id${pinned}`

  it.each([
    ['SetQty', ({ state }: Counted) => Transition.step(unchecked(SetQty), state, { id, qty: 7 })],
    ['Add', ({ state }: Counted) => Transition.step(unchecked(Add), state, { id })],
    ['Restock', ({ state }: Counted) => Transition.step(unchecked(Restock), state, { id })],
    ['Remove', ({ state }: Counted) => Transition.step(unchecked(Remove), state, { id })],
  ] as const)('%s reads the fields of the row at its key and of no other', (_, step) => {
    const held = counted(n)
    expect(Result.isSuccess(step(held))).toBe(true)
    expect([...held.reads.keys()].filter(index => index !== pinned)).toEqual([])
    expect(held.reads.has(pinned)).toBe(true)
  })

  it('Insert of a new key reads no row, and of a held key reads only that row', () => {
    const { state, reads } = counted(n)
    const fresh = Transition.step(unchecked(Insert), state, {
      id: 'new',
      price: 1,
      qty: 1,
      stock: 1,
    })
    expect(Result.isSuccess(fresh)).toBe(true)
    expect([...reads.keys()]).toEqual([])
    const held = Transition.step(unchecked(Insert), state, {
      id: `id${pinned}`,
      price: 1,
      qty: 1,
      stock: 1,
    })
    expect(Result.getOrThrow(held).state).toBe(state)
    expect([...reads.keys()].filter(index => index !== pinned)).toEqual([])
  })

  it('a write by a key no row holds reads no row', () => {
    const { state, reads } = counted(n)
    expect(
      Result.getOrThrow(Transition.step(unchecked(SetQty), state, { id: 'absent', qty: 7 })).state,
    ).toBe(state)
    expect([...reads.keys()]).toEqual([])
  })
})
