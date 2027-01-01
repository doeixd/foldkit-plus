/**
 * Two placements whose keys share a name: a row machine placed by
 * `Machine.each` inside another row machine's state, both lists keyed by a
 * field called `id`. Each placement's key reads its own row: wherever the
 * child's input already declares a field named like the key (whether from an
 * inner `Machine.each` or the child's own input), the child's input moves
 * under `input` beside the key, so neither key overwrites the other.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'

const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int, label: Schema.String })
const Items = Arr.keyed(Item, each => each.id)
const ItemMachine = Machine.make({
  state: Item,
  transitions: {
    Bump: Transition.make({
      state: Item,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.qty, Num.add(state.qty, input.by))],
    }),
    // Its record reads only the input.
    Relabel: Transition.make({
      state: Item,
      input: Schema.Struct({ to: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.label, input.to)],
      emits: ({ input }) => [Transition.emit('Relabelled', { to: input.to })],
    }),
    // The child's own input has a field named like the list's key: nested under `input` so both stay addressable.
    Touch: Transition.make({
      state: Item,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.label, input.id)],
    }),
    // An opaque child, which the placed step runs on the row with the child's own input.
    Stamp: Transition.opaque({
      name: 'Stamp',
      state: Item,
      input: Schema.Struct({ t: Schema.String }),
      reads: ({ state }) => [state.label],
      writes: ({ state }) => [state.label],
      run: (state, input) => ({ ...state, label: `${state.label}${input.t}` }),
    }),
  },
})

const Mid = Schema.Struct({ id: Schema.String, items: Items })
const MidMachine = Machine.make({
  state: Mid,
  transitions: Machine.each(Path.from(Mid).items, ItemMachine).transitions,
})
const Mids = Arr.keyed(Mid, each => each.id)
const Root = Schema.Struct({ mids: Mids })
const placed = Machine.each(Path.from(Root).mids, MidMachine).transitions

const root = () => ({
  mids: Keyed.make(Mids, [
    {
      id: 'o',
      items: Keyed.make(Items, [
        { id: 'p', qty: 1, label: '' },
        { id: 'o', qty: 5, label: '' },
      ]),
    },
    { id: 'm', items: Keyed.make(Items, [{ id: 'p', qty: 10, label: '' }]) },
  ]),
})

const items = (state: typeof Root.Type) =>
  Keyed.toArray(state.mids).map(mid => [mid.id, Keyed.toArray(mid.items)] as const)

describe('nested placements whose keys share a name', () => {
  it("each placement's key reads its own row", () => {
    const stepped = Transition.step(placed.Bump, root(), { id: 'o', input: { id: 'p', by: 2 } })
    expect(items(Result.getOrThrow(stepped).state)).toEqual([
      [
        'o',
        [
          { id: 'p', qty: 3, label: '' },
          { id: 'o', qty: 5, label: '' },
        ],
      ],
      ['m', [{ id: 'p', qty: 10, label: '' }]],
    ])
    const other = Transition.step(placed.Bump, root(), { id: 'm', input: { id: 'p', by: 1 } })
    expect(items(Result.getOrThrow(other).state)[1]).toEqual([
      'm',
      [{ id: 'p', qty: 11, label: '' }],
    ])
    // An outer key with no inner row of that key is refused, not read as the inner key.
    expect(
      Result.isFailure(
        Transition.step(placed.Bump, root(), { id: 'm', input: { id: 'o', by: 1 } }),
      ),
    ).toBe(true)
  })

  it("reads a record of the child's input where the placed input holds it", () => {
    const deep = Result.getOrThrow(
      Transition.step(placed.Relabel, root(), { id: 'o', input: { id: 'p', to: 'x' } }),
    )
    expect(items(deep.state)[0]![1][0]).toEqual({ id: 'p', qty: 1, label: 'x' })
    expect(deep.emitted).toEqual([{ _tag: 'Relabelled', to: 'x' }])
  })

  it("nests a child's own input field named like the key so both stay addressable", () => {
    const once = Machine.each(Path.from(Mid).items, ItemMachine).transitions.Touch
    const mid = { id: 'o', items: Keyed.make(Items, [{ id: 'p', qty: 1, label: '' }]) }
    const stepped = Result.getOrThrow(Transition.step(once, mid, { id: 'p', input: { id: 'tag' } }))
    expect(Keyed.toArray(stepped.state.items)).toEqual([{ id: 'p', qty: 1, label: 'tag' }])
    const deep = Result.getOrThrow(
      Transition.step(placed.Touch, root(), { id: 'm', input: { id: 'p', input: { id: 'deep' } } }),
    )
    expect(items(deep.state)[1]).toEqual(['m', [{ id: 'p', qty: 10, label: 'deep' }]])
  })

  it("runs an opaque child on its row with the child's own input", () => {
    const stamped = Result.getOrThrow(
      Transition.step(placed.Stamp, root(), { id: 'o', input: { id: 'o', t: '!' } }),
    )
    expect(items(stamped.state)[0]![1]).toEqual([
      { id: 'p', qty: 1, label: '' },
      { id: 'o', qty: 5, label: '!' },
    ])
  })

  it('beside a child input with no field of the key name, the key is a field of the input, as before', () => {
    const once = Machine.each(Path.from(Mid).items, ItemMachine).transitions.Bump
    const mid = { id: 'o', items: Keyed.make(Items, [{ id: 'p', qty: 1, label: '' }]) }
    const stepped = Result.getOrThrow(Transition.step(once, mid, { id: 'p', by: 4 }))
    expect(Keyed.toArray(stepped.state.items)).toEqual([{ id: 'p', qty: 5, label: '' }])
  })
})

describe("a child's input placed under `input` holds an Option", () => {
  const Row = Schema.Struct({ id: Schema.String, by: Schema.Int })
  const Rows = Arr.keyed(Row, each => each.id)
  const Input = Schema.Struct({ id: Schema.String, by: Schema.Option(Schema.Int) })
  const Put = Transition.make({
    state: Row,
    input: Input,
    when: ({ input }) => Opt.isSome(input.by),
    apply: ({ state, input }) => [Transition.set(state.by, Opt.getOrElse(input.by, 0))],
  })
  const List = Schema.Struct({ rows: Rows })
  const row = Machine.make({ state: Row, transitions: { Put } })
  const placedPut = Machine.each(Path.from(List).rows, row).transitions.Put

  it('is read as the placed input Schema declares each position', () => {
    const Placed = Schema.Struct({ id: Schema.String, input: Input })
    const own = Node.inSlice(Path.nodeOf(Path.from(Placed).input.by), ['input'])
    const reads: Array<Node.PathNode> = []
    Node.mapPaths(Path.nodeOf(placedPut.when), path => {
      if (path.segments.join('.') === 'input.input.by') reads.push(path)
      return path
    })
    expect(reads).not.toEqual([])
    for (const { forms } of reads) {
      expect(forms).toEqual({
        positions: ['storage', 'exact', 'exact', 'option'],
        terminal: 'declared',
      })
      expect(Node.$is('Path')(own) ? own.forms : undefined).toEqual(forms)
    }
  })

  it('writes what the Option holds, and is refused where it holds nothing', () => {
    const state = () => ({ rows: Keyed.make(Rows, [{ id: 'a', by: 0 }]) })
    const run = (by: Option.Option<number>) =>
      Transition.run(placedPut, state(), { id: 'a', input: { id: 'other', by } })
    const stepped = Result.getOrThrow(run(Option.some(4)))
    expect(Keyed.toArray(stepped.rows)).toEqual([{ id: 'a', by: 4 }])
    expect(Result.isFailure(run(Option.none()))).toBe(true)
  })
})
