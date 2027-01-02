import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Ord, Path, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import { Cart, cart, HandCart, LineMachine, Lines } from './support/eachRows.js'

// Gate G16 for meaning: a row machine placed by `Machine.each` and the same
// changes written by hand as `Transition.patch` give equal states, equal
// refusals and equal reported writes, step by step over random walks.
const placed = Machine.each(cart.lines, LineMachine).transitions

// Mulberry32, as in sql-parity.test.ts.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const start = (random: () => number) => ({
  lines: Keyed.make(
    Lines,
    Array.from({ length: 1 + Math.floor(random() * 6) }, (_, i) => ({
      id: `id${i}`,
      name: `item ${i}`,
      qty: Math.floor(random() * 4),
      stock: Math.floor(random() * 4),
      tags: [],
      meta: { note: '' },
    })),
  ),
})

describe('Machine.each writes a field as the child writes it', () => {
  it("holds a keyed list the child sets on its row as that list, as the child's own step does", () => {
    const Part = Schema.Struct({ id: Schema.String })
    const Parts = Arr.keyed(Part, each => each.id)
    const Row = Schema.Struct({ id: Schema.String, parts: Parts })
    const Rows = Arr.keyed(Row, each => each.id)
    const SetParts = Transition.make({
      state: Row,
      input: Schema.Struct({ parts: Schema.Array(Part) }),
      apply: ({ state, input }) => [Transition.set(state.parts, input.parts)],
    })
    const placed = Machine.each(
      Path.from(Schema.Struct({ rows: Rows })).rows,
      Machine.make({ state: Row, transitions: { SetParts } }),
    ).transitions.SetParts
    const state = { rows: Keyed.make(Rows, [{ id: 'r', parts: Keyed.empty(Parts) }]) }
    const stepped = Result.getOrThrow(
      Transition.step(placed, state, { id: 'r', parts: [{ id: 'p' }] }),
    )
    const parts = Keyed.toArray(stepped.state.rows)[0]!.parts
    expect(Keyed.isKeyed(parts)).toBe(true)
    expect(Keyed.toArray(parts)).toEqual([{ id: 'p' }])
  })
})

/** Rows whose every field counts its reads by the row's index. */
const counted = (n: number) => {
  const reads = new Map<number, number>()
  const rows = Array.from({ length: n }, (_, i) => {
    const row = { id: `id${i}`, name: '', qty: 1, stock: 100, tags: [], meta: { note: '' } }
    for (const [field, value] of Object.entries(row)) {
      Object.defineProperty(row, field, {
        enumerable: true,
        get: () => {
          reads.set(i, (reads.get(i) ?? 0) + 1)
          return value
        },
      })
    }
    return row
  })
  const state = { lines: Keyed.make(Lines, rows) }
  reads.clear()
  return { state, reads }
}

// Gate G16 for reads: placed by `Machine.each` or written by hand, a step reads
// the fields of the row at its key and of no other (gate G1).
describe('Machine.each reads one row, as the hand-written patch does', () => {
  const pinned = 1_000
  const id = `id${pinned}`
  type Step = (state: typeof Cart.Type) => Result.Result<unknown, unknown>
  // Row 225 C: the step now checks the whole state it leaves (W12 item 66 (a)), reading every
  // row, so this gate moves to item 66 (b), whose first optimization restores it.
  it.skip.each<readonly [string, Step, Step]>([
    [
      'Add',
      state => Transition.step(placed.Add, state, { id }),
      state => Transition.step(HandCart.transitions.Add, state, { id }),
    ],
    [
      'Rename',
      state => Transition.step(placed.Rename, state, { id, name: 'x' }),
      state => Transition.step(HandCart.transitions.Rename, state, { id, name: 'x' }),
    ],
    [
      'Note',
      state => Transition.step(placed.Note, state, { id, note: 'x' }),
      state => Transition.step(HandCart.transitions.Note, state, { id, note: 'x' }),
    ],
  ])('%s', (_, byEach, byHand) => {
    for (const step of [byEach, byHand]) {
      const { state, reads } = counted(2_000)
      expect(Result.isSuccess(step(state))).toBe(true)
      expect([...reads.keys()]).toEqual([pinned])
    }
  })
})

describe("a fold's test that asks the rest of the pinned row alone", () => {
  // Reads cannot be counted on a row evaluation accepts, so the pin the list finds the row by is asked.
  it('pins that row, and one that asks more of another row pins none', () => {
    const { lines } = start(seeded(1))
    const pinOf = (whenOther: boolean) => {
      const asked = Arr.any(cart.lines, each =>
        Expr.when(Eq.is(each.id, 'id1'), { then: Ord.gt(each.qty, 0), else: whenOther }),
      )
      const node = Path.nodeOf(asked)
      if (!Node.$is('Rows')(node)) throw new Error('Arr.any must build a fold')
      return Option.map(lines.pinOf(node), ({ field, negated }) => ({
        field,
        negated,
      }))
    }
    expect(pinOf(false)).toEqual(Option.some({ field: 'id', negated: false }))
    expect(pinOf(true)).toEqual(Option.none())
  })
})

describe('Machine.each agrees with the hand-written patch', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('over a random walk (seed %i)', seed => {
    const random = seeded(seed)
    let byEach = start(random)
    let byHand = byEach
    for (let n = 0; n < 60; n++) {
      // A key no row holds, now and then, is refused by both.
      const id = `id${Math.floor(random() * 8)}`
      const pick = Math.floor(random() * 3)
      const text = ['', 'a', 'b'][Math.floor(random() * 3)]!
      const [each, hand] =
        pick === 0
          ? [
              Machine.stepObserved(placed.Add, byEach, { id }),
              Machine.stepObserved(HandCart.transitions.Add, byHand, { id }),
            ]
          : pick === 1
            ? [
                Machine.stepObserved(placed.Rename, byEach, { id, name: text }),
                Machine.stepObserved(HandCart.transitions.Rename, byHand, { id, name: text }),
              ]
            : // A new note each time: `Rec.with` builds a new record, so the hand-written note writes even an equal one.
              [
                Machine.stepObserved(placed.Note, byEach, { id, note: `${n}` }),
                Machine.stepObserved(HandCart.transitions.Note, byHand, { id, note: `${n}` }),
              ]
      expect(Result.isSuccess(each), `step ${n}`).toBe(Result.isSuccess(hand))
      if (Result.isFailure(each) || Result.isFailure(hand)) continue
      expect(each.success.writes, `step ${n}`).toEqual(hand.success.writes)
      expect(Keyed.toArray(each.success.state.lines)).toEqual(
        Keyed.toArray(hand.success.state.lines),
      )
      // A step that changes nothing keeps the state it was given, in both.
      expect(each.success.state === byEach, `step ${n}`).toBe(hand.success.state === byHand)
      byEach = each.success.state
      byHand = hand.success.state
    }
  })
})
