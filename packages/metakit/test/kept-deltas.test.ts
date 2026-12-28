import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Transition } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { entriesOfTable } from '../src/keptPositions.js'

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

interface Item {
  readonly id: string
  readonly v: number
}

const makeTable = (rows: ReadonlyArray<Item>) =>
  Kept.tableFromEntries(
    'id',
    rows.map(r => [r.id, r] as const),
  )

describe('the origin of a table passed to a delta', () => {
  const Lines = Arr.keyed(Schema.Struct({ id: Schema.String, v: Schema.Number }), item => item.id)
  const rows = [
    { id: 'a', v: 1 },
    { id: 'b', v: 2 },
  ]
  const part = Keyed.partial(Lines, rows)
  const change = Kept.removedDelta('a', rows[0]!)
  const whole = Keyed.make(Lines, rows)
  const relabeled: Keyed.KeyedTable<Item> = Object.create(whole, { keyField: { value: 'v' } })

  it.each([
    ['a different object with the same genuine parts', relabeled],
    ['a partial list', part],
  ] as const)('refuses %s even for an empty batch', (_, table) => {
    expect(() => Kept.applyDelta(table, change)).toThrow(TypeError)
    expect(() => Kept.applyDeltas(table, [change])).toThrow(TypeError)
    expect(() => Kept.applyDeltas(table, [])).toThrow(TypeError)
    expect(() => Kept.diffTables(table, table)).toThrow(TypeError)
    expect(() => Kept.deltasFromObserved([], table, table, [])).toThrow(TypeError)
    expect(() => Kept.tableGet(table, 'b')).toThrow(TypeError)
    for (const [before, after] of [
      [whole, table],
      [table, whole],
    ] as const) {
      expect(() => Kept.diffTables(before, after)).toThrow(TypeError)
      expect(() => Kept.deltasFromObserved([], before, after, [])).toThrow(TypeError)
    }
  })
})

describe('RowDelta laws (apply, compose, atomic batch, ObservedWrite lowering)', () => {
  it('apply law: applyDeltas(before, diffTables(before, after)) equals after in values and order', () => {
    const draw = prng(2026)
    let before = makeTable(Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, v: draw(100) })))

    for (let round = 0; round < 100; round++) {
      const rows = before.toArray().slice()
      const ops = 1 + draw(6)
      for (let op = 0; op < ops; op++) {
        const kind = draw(4)
        if (kind === 0 && rows.length > 0) {
          rows.splice(draw(rows.length), 1)
        } else if (kind === 1) {
          const id = `k${draw(80)}`
          if (!rows.some(r => r.id === id)) {
            rows.splice(draw(rows.length + 1), 0, { id, v: draw(100) })
          }
        } else if (kind === 2 && rows.length > 0) {
          const at = draw(rows.length)
          rows[at] = { id: rows[at]!.id, v: draw(100) }
        } else if (rows.length > 1) {
          const from = draw(rows.length)
          const [moved] = rows.splice(from, 1)
          rows.splice(draw(rows.length + 1), 0, moved!)
        }
      }
      const after = makeTable(rows)
      const deltas = Kept.diffTables(before, after)
      const applied = Kept.applyDeltas(before, deltas)
      expect(entriesOfTable(applied)).toEqual(entriesOfTable(after))
      before = after
    }
  })

  it('reports both changes when one key moves earlier and changes value, by diff or sparse observation', () => {
    const draw = prng(986)
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, v: draw(100) }))
    let before = makeTable(rows)
    for (let round = 0; round < 100; round++) {
      // Moving earlier forces the diff to place this key before the rows it crosses.
      const from = 1 + draw(rows.length - 1)
      const to = draw(from)
      const old = rows[from]!
      const changed = { id: old.id, v: old.v + 1 }
      rows.splice(from, 1)
      rows.splice(to, 0, changed)
      const after = makeTable(rows)
      const key = { field: 'id', value: old.id }
      const sparse = Kept.deltasFromObserved(['rows'], before, after, [
        { kind: 'keyed-remove', path: ['rows'], key },
        { kind: 'keyed-insert', path: ['rows'], key, index: to, value: changed },
      ])
      for (const deltas of [Kept.diffTables(before, after), sparse]) {
        // Replay alone misses a lost update while a move can still carry a row.
        expect(deltas).toHaveLength(2)
        expect(deltas).toContainEqual(Kept.updatedDelta(old.id, old, changed))
        expect(deltas).toContainEqual(
          expect.objectContaining({ _tag: 'Moved', key: old.id, from, to }),
        )
        expect(Kept.applyDeltas(before, deltas).toArray()).toStrictEqual(rows)
      }
      before = after
    }
  })

  it('single-key composition law: applying composeKeyDeltas(d1, d2) equals applying d1 then d2', () => {
    const draw = prng(705)
    const baseRows: ReadonlyArray<Item> = [
      { id: 'a', v: 1 },
      { id: 'b', v: 2 },
      { id: 'c', v: 3 },
      { id: 'd', v: 4 },
    ]
    const base = makeTable(baseRows)

    const genDeltaForKey = (
      table: ReturnType<typeof makeTable>,
      key: string,
    ): Kept.RowDelta<Item, string> => {
      const held = Kept.tableGet(table, key)
      if (held._tag === 'None') {
        const row = { id: key, v: draw(50) }
        return draw(2) === 0
          ? Kept.addedDelta(key, row, draw(table.size + 1))
          : Kept.addedDelta(key, row)
      }
      const curRow = held.value
      const curAt = table.toArray().findIndex(r => r.id === key)
      const choice = draw(3)
      if (choice === 0) {
        return draw(2) === 0
          ? Kept.removedDelta(key, curRow, curAt)
          : Kept.removedDelta(key, curRow)
      }
      if (choice === 1) {
        return Kept.updatedDelta(key, curRow, { id: key, v: draw(50) })
      }
      const to = draw(table.size)
      return Kept.movedDelta(key, curAt, to, curRow)
    }

    const keys = ['a', 'b', 'c', 'd', 'e']
    for (let i = 0; i < 300; i++) {
      const key = keys[draw(keys.length)]!
      const d1 = genDeltaForKey(base, key)
      const after1 = Kept.applyDelta(base, d1)
      const d2 = genDeltaForKey(after1, key)
      const sequential = Kept.applyDelta(after1, d2)
      const composed = Kept.composeKeyDeltas(d1, d2)
      const direct = Kept.applyDeltas(base, composed)
      expect(entriesOfTable(direct)).toEqual(entriesOfTable(sequential))
    }

    // Specific cancellations
    expect(
      Kept.composeKeyDeltas(
        Kept.addedDelta('x', { id: 'x', v: 1 }, 0),
        Kept.removedDelta('x', { id: 'x', v: 1 }, 0),
      ),
    ).toEqual([])
    expect(
      Kept.composeKeyDeltas(
        Kept.updatedDelta('a', { id: 'a', v: 1 }, { id: 'a', v: 2 }),
        Kept.updatedDelta('a', { id: 'a', v: 2 }, { id: 'a', v: 1 }),
      ),
    ).toEqual([])
    expect(
      Kept.composeKeyDeltas(
        Kept.movedDelta('a', 0, 2, { id: 'a', v: 1 }),
        Kept.movedDelta('a', 2, 0, { id: 'a', v: 1 }),
      ),
    ).toEqual([])
    expect(() =>
      Kept.composeKeyDeltas(
        Kept.addedDelta('a', { id: 'a', v: 1 }),
        Kept.removedDelta('b', { id: 'b', v: 2 }),
      ),
    ).toThrow()
  })

  it('batch composition law: applying composeDeltas(b1, b2) equals applying b1 then b2', () => {
    const draw = prng(91)
    let base = makeTable([
      { id: 'k0', v: 0 },
      { id: 'k1', v: 1 },
      { id: 'k2', v: 2 },
      { id: 'k3', v: 3 },
      { id: 'k4', v: 4 },
    ])

    const genBatch = (
      start: ReturnType<typeof makeTable>,
    ): ReadonlyArray<Kept.RowDelta<Item, string>> => {
      const out: Array<Kept.RowDelta<Item, string>> = []
      let cur = start
      const len = 1 + draw(5)
      for (let i = 0; i < len; i++) {
        const key = `k${draw(8)}`
        const held = Kept.tableGet(cur, key)
        let d: Kept.RowDelta<Item, string>
        if (held._tag === 'None') {
          d = Kept.addedDelta(key, { id: key, v: draw(50) }, draw(cur.size + 1))
        } else {
          const at = cur.toArray().findIndex(r => r.id === key)
          const c = draw(3)
          d =
            c === 0
              ? Kept.removedDelta(key, held.value, at)
              : c === 1
                ? Kept.updatedDelta(key, held.value, { id: key, v: draw(50) })
                : Kept.movedDelta(key, at, draw(cur.size), held.value)
        }
        out.push(d)
        cur = Kept.applyDelta(cur, d)
      }
      return out
    }

    for (let round = 0; round < 150; round++) {
      const b1 = genBatch(base)
      const mid = Kept.applyDeltas(base, b1)
      const b2 = genBatch(mid)
      const seq = Kept.applyDeltas(mid, b2)
      const comp = Kept.composeDeltas(b1, b2)
      const direct = Kept.applyDeltas(base, comp)
      expect(entriesOfTable(direct)).toEqual(entriesOfTable(seq))
      base = seq
    }
  })

  it('lowers Machine.stepObserved writes to RowDeltas without reading untouched rows', () => {
    const Line = Schema.Struct({
      id: Schema.String,
      qty: Schema.Int,
      price: Schema.Int,
    })
    const Lines = Arr.keyed(Line, each => each.id)
    const Cart = Schema.Struct({
      lines: Lines,
      note: Schema.String,
    })

    const IncQty = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({
          qty: Num.add(row.qty, 1),
        })),
      ],
    })
    const AddLine = Transition.make({
      state: Cart,
      input: Line,
      apply: ({ state, input }) => [Transition.append(state.lines, input)],
    })
    const RemoveLine = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [
        Transition.removeWhere(state.lines, row => Eq.is(row.id, input.id)),
      ],
    })
    const SetNote = Transition.make({
      state: Cart,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.note, input.note)],
    })

    const initialRows = Array.from({ length: 100 }, (_, i) => ({
      id: `l${i}`,
      qty: i + 1,
      price: 100,
    }))
    let state = { lines: Keyed.make(Lines, initialRows), note: 'init' }

    // 1. Disjoint write emits [] in O(1).
    const rNote = Machine.stepObserved(SetNote, state, { note: 'updated' })
    expect(Result.isSuccess(rNote)).toBe(true)
    if (Result.isSuccess(rNote)) {
      const deltas = Kept.deltasFromObserved(
        ['lines'],
        state.lines,
        rNote.success.state.lines,
        rNote.success.writes,
      )
      expect(deltas).toEqual([])
      state = rNote.success.state
    }

    // 2. Keyed patch lowers to a single Updated delta and reads no other rows.
    const rPatch = Machine.stepObserved(IncQty, state, { id: 'l42' })
    expect(Result.isSuccess(rPatch)).toBe(true)
    if (Result.isSuccess(rPatch)) {
      const deltas = Kept.deltasFromObserved(
        ['lines'],
        state.lines,
        rPatch.success.state.lines,
        rPatch.success.writes,
      )
      expect(deltas).toHaveLength(1)
      expect(deltas[0]!._tag).toBe('Updated')
      expect(Kept.applyDeltas(state.lines, deltas).toArray()).toEqual(
        rPatch.success.state.lines.toArray(),
      )
      state = rPatch.success.state
    }

    // 3. Append lowers to Added delta.
    const rAdd = Machine.stepObserved(AddLine, state, { id: 'l100', qty: 5, price: 250 })
    expect(Result.isSuccess(rAdd)).toBe(true)
    if (Result.isSuccess(rAdd)) {
      const deltas = Kept.deltasFromObserved(
        ['lines'],
        state.lines,
        rAdd.success.state.lines,
        rAdd.success.writes,
      )
      expect(deltas).toHaveLength(1)
      expect(deltas[0]!._tag).toBe('Added')
      expect(Kept.applyDeltas(state.lines, deltas).toArray()).toEqual(
        rAdd.success.state.lines.toArray(),
      )
      state = rAdd.success.state
    }

    // 4. RemoveWhere lowers to Removed delta.
    const rRem = Machine.stepObserved(RemoveLine, state, { id: 'l10' })
    expect(Result.isSuccess(rRem)).toBe(true)
    if (Result.isSuccess(rRem)) {
      const deltas = Kept.deltasFromObserved(
        ['lines'],
        state.lines,
        rRem.success.state.lines,
        rRem.success.writes,
      )
      expect(deltas).toHaveLength(1)
      expect(deltas[0]!._tag).toBe('Removed')
      expect(Kept.applyDeltas(state.lines, deltas).toArray()).toEqual(
        rRem.success.state.lines.toArray(),
      )
    }
  })
})
