/**
 * The judge over a partly known keyed list (W12 item 42 (e), item 14's slice):
 * `Keyed.partial(Lines, rows)` holds the known rows by key with `whole: false`.
 * A fold whose test pins the key is answered from the pinned row where it is
 * known and is open where it is not; a fold over every row is open unless a
 * known row decides it (`any`, `every`); `count` and `sum` stay open.
 * Generated: every answer the judge gives is the answer evaluation gives on
 * every completion of the rows the list lacks.
 * `pnpm mutate packages/metakit/test/keyed-judge.mutations.ts`
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import * as Tree from '../src/keyedTree.js'
import { Arr, Bool, Eq, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { evalNode, Settled, settleNode } from '@doeixd/metakit/build'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'

// `qty` is an integer, so a conjunct over it cannot refuse and pins the key beside it.
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, on: Schema.Boolean })
type Line = typeof Line.Type
const Lines = Arr.keyed(Line, each => each.id)
const Input = Schema.Struct({ id: Schema.String, qty: Schema.Number })
const $ = Path.forSchema(Schema.Struct({ lines: Lines, input: Input }))

const ids = ['a', 'b', 'c', 'd', 'e']

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const pinned = (row: Path.PathAccessor<unknown, Line>) => Eq.is(row.id, $.input.id)

const folds: Record<string, { readonly node: Node.Node; readonly pins: boolean }> = {
  'any, pinned': { node: Path.nodeOf(Arr.any($.lines, pinned)), pins: true },
  'any, pinned in a conjunction': {
    node: Path.nodeOf(
      Arr.any($.lines, row => Bool.and(Ord.lt(row.qty, 5), Eq.is($.input.id, row.id))),
    ),
    pins: true,
  },
  'count, pinned': { node: Path.nodeOf(Arr.count($.lines, pinned)), pins: true },
  'sum, pinned': { node: Path.nodeOf(Arr.sum($.lines, row => row.qty, pinned)), pins: true },
  'min, pinned': {
    node: Path.nodeOf(Arr.min($.lines, row => Num.add(row.qty, $.input.qty), pinned)),
    pins: true,
  },
  'find, pinned': { node: Path.nodeOf(Arr.find($.lines, pinned)), pins: true },
  'find, pinned, a value': {
    node: Path.nodeOf(Arr.find($.lines, pinned, row => row.qty)),
    pins: true,
  },
  'every, pinned': { node: Path.nodeOf(Arr.every($.lines, pinned)), pins: false },
  'any, not pinned': { node: Path.nodeOf(Arr.any($.lines, row => row.on)), pins: false },
  'every, not pinned': { node: Path.nodeOf(Arr.every($.lines, row => row.on)), pins: false },
  'count, not pinned': {
    node: Path.nodeOf(Arr.count($.lines, row => Ord.gt(row.qty, 1))),
    pins: false,
  },
  'sum, not pinned': { node: Path.nodeOf(Arr.sum($.lines, row => row.qty)), pins: false },
  'find, not pinned': { node: Path.nodeOf(Arr.find($.lines, row => row.on)), pins: false },
  'count of the list': { node: Path.nodeOf(Arr.count($.lines)), pins: false },
}

const row = (draw: (below: number) => number, id: string): Line => ({
  id,
  qty: [-1, 0, 1, 2, 5][draw(5)]!,
  on: draw(2) === 0,
})

/** What a reader compares of an answer: a keyed list as its rows, a refusal as its reason. */
const seen = (value: unknown): unknown =>
  Node.isRefusal(value)
    ? { refused: value.reason }
    : Keyed.isKeyed(value)
      ? Keyed.toArray(value)
      : value

const draws = (seed: number) => {
  const draw = prng(seed)
  const known: Array<Line> = []
  const lacking: Array<string> = []
  for (const id of ids) draw(2) === 0 ? known.push(row(draw, id)) : lacking.push(id)
  for (let i = known.length - 1; i > 0; i--) {
    const j = draw(i + 1)
    ;[known[i], known[j]] = [known[j]!, known[i]!]
  }
  const input = { id: ids[draw(ids.length)]!, qty: [0, 1, 3][draw(3)]! }
  /** A list the known rows are part of: some of the lacking rows, at any place. */
  const completion = (): ReadonlyArray<Line> => {
    const rows = [...known]
    for (const id of lacking) {
      if (draw(3) === 0) continue
      rows.splice(draw(rows.length + 1), 0, row(draw, id))
    }
    return rows
  }
  return { known, input, completion }
}

describe('the judge over a partly known keyed list', () => {
  it('answers a pinned count without materializing the partial list', () => {
    const lines = Keyed.partial(Lines, [{ id: 'a', qty: 1, on: true }])
    const input = { id: 'a', qty: 1 }
    const count = Arr.count($.lines, pinned)
    const columns = vi.spyOn(Tree, 'columnInto')
    try {
      expect(settleNode(Path.nodeOf(count), { lines, input })).toEqual(Settled.Known({ value: 1 }))
      expect(columns.mock.calls.length).toBe(0)
      expect(lines.toArray()).toHaveLength(1)
      expect(columns.mock.calls.length).toBeGreaterThan(0)
    } finally {
      columns.mockRestore()
    }
  })

  it('gives only answers every completion of the lacking rows gives', () => {
    const answered = new Map<string, { known: number; open: number }>()
    for (let seed = 1; seed <= 150; seed++) {
      const { known, input, completion } = draws(seed)
      const partial = { lines: Keyed.partial(Lines, known), input }
      for (const [name, { node }] of Object.entries(folds)) {
        const tally = answered.get(name) ?? { known: 0, open: 0 }
        answered.set(name, tally)
        const settled = settleNode(node, partial)
        if (!Settled.$is('Known')(settled)) {
          tally.open++
          continue
        }
        tally.known++
        for (let completed = 0; completed < 12; completed++) {
          const rows = completion()
          const full = evalNode(node, { lines: Keyed.make(Lines, rows), input })
          expect(seen(settled.value), `${name}, seed ${seed}, ${JSON.stringify(rows)}`).toEqual(
            seen(full),
          )
        }
      }
    }
    // Neither side is vacuous: a pinned fold is sometimes answered and sometimes open.
    for (const [name, { pins }] of Object.entries(folds)) {
      const tally = answered.get(name)!
      if (pins) expect(tally.known, name).toBeGreaterThan(10)
      if (pins) expect(tally.open, name).toBeGreaterThan(10)
    }
    expect(answered.get('count of the list')).toEqual({ known: 0, open: 150 })
    expect(answered.get('sum, not pinned')!.known).toBe(0)
    expect(answered.get('count, not pinned')!.known).toBe(0)
  })

  const lines = [
    { id: 'a', qty: 2, on: true },
    { id: 'b', qty: 0, on: false },
  ]
  const settle = (node: Node.Node, id: string, held: unknown) =>
    settleNode(node, { lines: held, input: { id, qty: 1 } })

  it('keeps the known rows partial through each kind of rebuild', () => {
    const extra = { id: 'c', qty: 1, on: false }
    const changed = { id: 'a', qty: 3, on: true }
    const count = Path.nodeOf(Arr.count($.lines))
    for (const list of [Keyed.partial(Lines, lines), Keyed.make(Lines, lines)]) {
      for (const [next, expected] of [
        [list.append(extra), [...lines, extra]],
        [list.replace('a', changed), [changed, lines[1]]],
        [list.remove('b'), [lines[0]]],
        [list.move('a', 1), [lines[1], lines[0]]],
        [list.rebuild([extra]), [extra]],
      ] as const) {
        if (Node.isRefusal(next)) throw next
        expect(next.toArray()).toEqual(expected)
        expect(next.whole).toBe(list.whole)
        const result = evalNode(count, { lines: next })
        if (list.whole) expect(result).toBe(expected.length)
        else expect(result).toMatchObject({ reason: 'unsupported' })
      }
    }
  })

  it('answers a pinned fold from the pinned row where it is known', () => {
    const partial = Keyed.partial(Lines, lines)
    expect(settle(Path.nodeOf(Arr.count($.lines, pinned)), 'a', partial)).toEqual(
      Settled.Known({ value: 1 }),
    )
    expect(settle(Path.nodeOf(Arr.sum($.lines, row => row.qty, pinned)), 'a', partial)).toEqual(
      Settled.Known({ value: 2 }),
    )
    expect(settle(Path.nodeOf(Arr.find($.lines, pinned, row => row.qty)), 'b', partial)).toEqual(
      Settled.Known({ value: 0 }),
    )
    // A pinned row that does not pass is no count, whatever the lacking rows hold.
    expect(
      settle(Path.nodeOf(Arr.count($.lines, row => Bool.and(pinned(row), row.on))), 'b', partial),
    ).toEqual(Settled.Known({ value: 0 }))
  })

  it('leaves a pinned fold open where its row is not known', () => {
    const partial = Keyed.partial(Lines, lines)
    for (const node of [
      Path.nodeOf(Arr.count($.lines, pinned)),
      Path.nodeOf(Arr.any($.lines, pinned)),
      Path.nodeOf(Arr.find($.lines, pinned)),
    ]) {
      expect(Settled.$is('Open')(settle(node, 'z', partial))).toBe(true)
    }
    // The same list held whole has no such row.
    expect(settle(Path.nodeOf(Arr.count($.lines, pinned)), 'z', Keyed.make(Lines, lines))).toEqual(
      Settled.Known({ value: 0 }),
    )
  })

  it('leaves a fold over every row but the pinned one open', () => {
    const partial = Keyed.partial(Lines, lines)
    const others = Path.nodeOf(Arr.count($.lines, row => Bool.not(Eq.is(row.id, $.input.id))))
    expect(Settled.$is('Open')(settle(others, 'a', partial))).toBe(true)
    expect(settle(others, 'a', Keyed.make(Lines, lines))).toEqual(Settled.Known({ value: 1 }))
  })

  it('leaves a fold over every row open unless a known row decides it', () => {
    const partial = Keyed.partial(Lines, lines)
    expect(Settled.$is('Open')(settle(Path.nodeOf(Arr.count($.lines)), 'a', partial))).toBe(true)
    expect(
      Settled.$is('Open')(settle(Path.nodeOf(Arr.sum($.lines, row => row.qty)), 'a', partial)),
    ).toBe(true)
    expect(settle(Path.nodeOf(Arr.any($.lines, row => row.on)), 'a', partial)).toEqual(
      Settled.Known({ value: true }),
    )
    expect(settle(Path.nodeOf(Arr.every($.lines, row => row.on)), 'a', partial)).toEqual(
      Settled.Known({ value: false }),
    )
    expect(
      Settled.$is('Open')(
        settle(Path.nodeOf(Arr.any($.lines, row => Ord.gt(row.qty, 9))), 'a', partial),
      ),
    ).toBe(true)
  })

  it('reads no row of a partial list by its index', () => {
    const partial = Keyed.partial(Lines, lines)
    expect(Settled.$is('Open')(settle(Path.nodeOf(Arr.at($.lines, 0)), 'a', partial))).toBe(true)
    expect(Settled.$is('Open')(settle(Path.nodeOf(Arr.isEmpty($.lines)), 'a', partial))).toBe(true)
  })

  it('reads no field of the row at an index of a partial list', () => {
    const first = Node.Path({ segments: ['lines', '0', 'qty'], ast: Option.none() })
    expect(Settled.$is('Open')(settle(first, 'a', Keyed.partial(Lines, lines)))).toBe(true)
    expect(settle(first, 'a', Keyed.make(Lines, lines))).toEqual(Settled.Known({ value: 2 }))
  })

  it('evaluates any list op over a partial list as a refusal or as every completion does', () => {
    const ops: Record<string, Node.Node> = {
      ...Object.fromEntries(Object.entries(folds).map(([name, { node }]) => [name, node])),
      'keep, not pinned': Path.nodeOf(Arr.keep($.lines, row => row.on)),
      'keep, pinned': Path.nodeOf(Arr.keep($.lines, pinned)),
      isEmpty: Path.nodeOf(Arr.isEmpty($.lines)),
      at: Path.nodeOf(Arr.at($.lines, 0)),
      with: Path.nodeOf(Arr.with($.lines, 0, { id: 'a', qty: 1, on: true })),
      byKey: Path.nodeOf(Arr.byKey($.lines, $.input.id)),
      'row by index': Node.Path({ segments: ['lines', '0', 'qty'], ast: Option.none() }),
      'the list': Node.Path({ segments: ['lines'], ast: Option.none() }),
    }
    let refused = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { known, input, completion } = draws(seed)
      for (const [name, node] of Object.entries(ops)) {
        const value = seen(evalNode(node, { lines: Keyed.partial(Lines, known), input }))
        if (
          Node.isRefusal(value) ||
          (typeof value === 'object' && value !== null && 'refused' in value)
        ) {
          refused++
          continue
        }
        for (let completed = 0; completed < 8; completed++) {
          const rows = completion()
          expect(value, `${name}, seed ${seed}, ${JSON.stringify(rows)}`).toEqual(
            seen(evalNode(node, { lines: Keyed.make(Lines, rows), input })),
          )
        }
      }
    }
    expect(refused).toBeGreaterThan(60 * Object.keys(ops).length * 0.9)
  })

  it('is no value of the list Schema, so no state holds one', () => {
    const partial = Keyed.partial(Lines, lines)
    expect(Schema.is(Lines)(partial)).toBe(false)
    expect(Schema.is(Lines)(Keyed.make(Lines, lines))).toBe(true)
    expect(() => Schema.decodeUnknownSync(Schema.toType(Lines))(partial)).toThrow()
    const State = Schema.Struct({ lines: Lines })
    const install = Transition.make({
      state: State,
      input: Schema.Struct({ lines: Lines }),
      apply: ({ state, input }) => [Transition.set(state.lines, input.lines)],
    })
    const stepped = Transition.step(install, { lines: Keyed.empty(Lines) }, { lines: partial })
    // Refused, or what is installed is a whole list: never the partial one.
    if (Result.isSuccess(stepped)) expect(Result.getOrThrow(stepped).state.lines.whole).toBe(true)
  })

  it('refuses a pinned evaluation over a partial list, whose row may be one it lacks', () => {
    const value = evalNode(Path.nodeOf(Arr.count($.lines, pinned)), {
      lines: Keyed.partial(Lines, lines),
      input: { id: 'z', qty: 1 },
    })
    expect(seen(value)).toEqual({ refused: 'unsupported' })
  })

  it('refuses an evaluation over a partial list', () => {
    const value = evalNode(Path.nodeOf(Arr.count($.lines, row => Ord.gt(row.qty, 0))), {
      lines: Keyed.partial(Lines, lines),
      input: { id: 'a', qty: 1 },
    })
    expect(seen(value)).toEqual({ refused: 'unsupported' })
  })
})

describe('a partial list a write stores', () => {
  const Order = Schema.Struct({ order: Schema.Struct({ lines: Lines }) })
  const order = Path.from(Order).order
  const countNode = Path.nodeOf(Arr.count(Path.from(Order).order.lines))
  const storing = (lines: Keyed.Keyed<Line, 'id'>) =>
    Path.set(order, { order: { lines: Keyed.empty(Lines) } }, { lines })

  it('stays partial where the write drops a field its row does not declare', () => {
    const wide = { id: 'a', qty: 1, on: true, extra: 'dropped' }
    const { order: stored } = storing(Keyed.partial(Lines, [wide]))
    expect(Keyed.toArray(stored.lines)).toEqual([{ id: 'a', qty: 1, on: true }])
    expect(stored.lines.whole).toBe(false)
    expect(Settled.$is('Open')(settleNode(countNode, { order: stored }))).toBe(true)
    expect(evalNode(countNode, { order: stored })).toMatchObject({ reason: 'unsupported' })
    expect(storing(Keyed.make(Lines, [wide])).order.lines.whole).toBe(true)
  })

  // Its rows built again under the place's key would be a whole list, and a count over it an answer
  // from the rows known; a whole list of another declaration loses nothing, so it is taken.
  it('is refused where another declaration keyed it', () => {
    const declare = () =>
      Arr.keyed(
        Schema.Struct({ id: Schema.Int }),
        Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const),
      )
    const mine = declare()
    const Held = Schema.Struct({ held: Schema.Struct({ rows: mine }) })
    const stored = (rows: typeof mine.Type) =>
      Path.set(Path.from(Held).held, { held: { rows: Keyed.empty(mine) } }, { rows })
    expect(stored(Keyed.partial(mine, [{ id: 1 }])).held.rows.whole).toBe(false)
    expect(stored(Keyed.make(declare(), [{ id: 1 }])).held.rows.whole).toBe(true)
    expect(() => stored(Keyed.partial(declare(), [{ id: 1 }]))).toThrow('held in part')
  })
})
