import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'

// Rule 24: a keyed list and the array of its rows give every fold and every
// list write the same answer, the same refusal and the same reason; where the
// array's answer holds two rows of one key, the keyed list refuses it with
// `duplicate-key`. The terms are evaluated by the reference evaluator over an
// environment holding the list each way.
// `qty` is an integer, so a conjunct over it cannot refuse and pins the key beside it.
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, on: Schema.Boolean })
type Line = typeof Line.Type
const Lines = Arr.keyed(Line, each => each.id)
const Input = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  qty: Schema.Number,
  at: Schema.Number,
})
const $ = Path.forSchema(Schema.Struct({ lines: Lines, input: Input }))

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const ids = ['a', 'b', 'c', 'd', 'e', 'f']
const pick = <A>(draw: (below: number) => number, from: ReadonlyArray<A>): A =>
  from[draw(from.length)]!

/** Rows with unique keys in a shuffled order, and an input whose key a row holds, none holds, or none may hold. */
const draws = (seed: number) => {
  const draw = prng(seed)
  const rows: Array<Line> = []
  for (const id of ids) {
    if (draw(3) === 0) continue
    rows.push({ id, qty: pick(draw, [-1, 0, 1, 2, 5, 9]), on: draw(2) === 0 })
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = draw(i + 1)
    ;[rows[i], rows[j]] = [rows[j]!, rows[i]!]
  }
  const input = {
    id: pick(draw, [...ids, 'z', null, 'bad\u0000', '\uD800']),
    qty: pick(draw, [0, 1, 3, Number.NaN]),
    at: pick(draw, [0, 1, 2, 5, -1]),
  }
  return { rows, input }
}

/** What a reader compares of an answer: a keyed list as the array of its rows; a refusal as its reason. */
const seen = (value: unknown): unknown =>
  Node.isRefusal(value)
    ? { refused: value.reason }
    : Keyed.isKeyed(value)
      ? Keyed.toArray(value)
      : value

/** The refusal a keyed list gives a list of rows the array holds: of a key no row may hold (as `eq.is` refuses it), then of two rows of one key. */
const refusedRows = (value: unknown): unknown => {
  if (!Array.isArray(value)) return undefined
  const keys: Array<unknown> = value.map(row => row.id)
  if (keys.some(key => typeof key === 'string' && key.includes('\u0000')))
    return { refused: 'unportable' }
  return new Set(keys.map(key => (typeof key === 'string' ? Node.wellFormed(key) : key))).size !==
    keys.length
    ? { refused: 'duplicate-key' }
    : undefined
}

const agree = (
  node: Node.Node,
  env: (held: { input: typeof Input.Type; lines: unknown }) => unknown,
  seeds: ReadonlyArray<number>,
) => {
  for (const seed of seeds) {
    const { rows, input } = draws(seed)
    const held = Keyed.make(Lines, rows)
    const plain = evalNode(node, env({ input, lines: rows }))
    const keyed = evalNode(node, env({ input, lines: held }))
    expect(seen(keyed), `seed ${seed}`).toEqual(refusedRows(plain) ?? seen(plain))
    // A list the array leaves as it was, the keyed list leaves as it was too; one it changes stays keyed.
    if (plain === rows) expect(keyed, `seed ${seed}`).toBe(held)
    else if (Array.isArray(plain) && refusedRows(plain) === undefined)
      expect(Keyed.isKeyed(keyed), `seed ${seed}`).toBe(true)
  }
}

const pinned = (row: Path.PathAccessor<unknown, Line>) => Eq.is(row.id, $.input.id)

const folds = {
  'any, pinned': Arr.any($.lines, pinned),
  'any, pinned in a conjunction, either side': Arr.any($.lines, row =>
    Bool.and(Ord.lt(row.qty, 5), Eq.is($.input.id, row.id)),
  ),
  // `false and x` is refused where `x` is: a conjunct that may refuse is read on every row.
  'any, pinned beside a conjunct that may refuse': Arr.any($.lines, row =>
    Bool.and(Eq.is(row.id, $.input.id), Ord.lt(Num.add(row.qty, $.input.qty), 5)),
  ),
  'any, not pinned': Arr.any($.lines, row => row.on),
  'every, pinned': Arr.every($.lines, pinned),
  'every, pinned in a conjunction': Arr.every($.lines, row =>
    Bool.and(Eq.is(row.id, $.input.id), Ord.gte(row.qty, 0)),
  ),
  'count, pinned': Arr.count($.lines, pinned),
  'count, not pinned': Arr.count($.lines, row => Ord.gt(row.qty, $.input.qty)),
  'sum, pinned': Arr.sum($.lines, row => row.qty, pinned),
  'min, pinned': Arr.min($.lines, row => Num.add(row.qty, $.input.qty), pinned),
  'max, not pinned': Arr.max($.lines, row => row.qty),
  'find, pinned': Arr.find($.lines, pinned),
  'find, pinned, a value': Arr.find($.lines, pinned, row => row.qty),
  'keep, pinned': Arr.keep($.lines, pinned),
  'keep, the rest': Arr.keep($.lines, row => Bool.not(Eq.is(row.id, $.input.id))),
  'keep, the rest and the pinned row unless it is on': Arr.keep($.lines, row =>
    Bool.not(Bool.and(Eq.is(row.id, $.input.id), row.on)),
  ),
  'keep, not pinned': Arr.keep($.lines, row => row.on),
  byKey: Arr.byKey($.lines, $.input.id),
  'count of the list': Arr.count($.lines),
  isEmpty: Arr.isEmpty($.lines),
  at: Arr.at($.lines, $.input.at),
  with: Arr.with($.lines, $.input.at, { id: 'b', qty: 1, on: true }),
}

const State = Schema.Struct({ lines: Lines })
const WriteInput = Schema.Struct({
  id: Schema.String,
  qty: Schema.Number,
  at: Schema.Number,
  row: Line,
})
/** The value node of a transition's one write. */
const written = (transition: {
  readonly writes: ReadonlyArray<{ readonly value: { readonly node: Node.Node } }>
}) => transition.writes[0]!.value.node

const writes = {
  patch: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, input.qty) })),
      ],
    }),
  ),
  'patch of a key': written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.patch(state.lines, 'a', () => ({ id: input.id }))],
    }),
  ),
  patchWhere: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.lines,
          row => Ord.gt(row.qty, input.qty),
          row => ({ on: Bool.not(row.on) }),
        ),
      ],
    }),
  ),
  'patchWhere of a key': written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.lines,
          row => row.on,
          () => ({ id: input.id }),
        ),
      ],
    }),
  ),
  remove: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    }),
  ),
  removeWhere: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state }) => [Transition.removeWhere(state.lines, row => row.on)],
    }),
  ),
  insert: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.insert(state.lines, { id: input.id, qty: input.qty, on: true }),
      ],
    }),
  ),
  append: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.append(state.lines, { id: input.id, qty: input.qty, on: false }),
      ],
    }),
  ),
  move: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.move(state.lines, input.id, input.at)],
    }),
  ),
  setAt: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.setAt(state.lines, input.at, input.row)],
    }),
  ),
}

describe('a keyed list agrees with the array of its rows', () => {
  const seeds = Array.from({ length: 80 }, (_, i) => i + 1)

  it.each(Object.entries(folds))('%s', (_, expr) =>
    agree(expr.node, ({ input, lines }) => ({ input, lines }), seeds),
  )

  it.each(Object.entries(writes))('the write %s', (_, node) =>
    agree(
      node,
      ({ input, lines }) => ({
        state: { lines },
        input: {
          ...input,
          id: input.id ?? 'z',
          row: { id: input.id ?? 'b', qty: input.qty, on: true },
        },
        supplied: {},
      }),
      seeds,
    ),
  )

  it('draws keys a row holds, none holds, null, and one no row may hold', () => {
    const kinds = new Set(
      seeds.map(seed => {
        const { rows, input } = draws(seed)
        if (input.id === null) return 'null'
        if (input.id.includes('\u0000')) return 'nul'
        return rows.some(row => row.id === input.id) ? 'held' : 'absent'
      }),
    )
    expect([...kinds].sort()).toEqual(['absent', 'held', 'nul', 'null'])
  })
})
