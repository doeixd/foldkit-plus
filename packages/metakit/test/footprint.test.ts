/**
 * What a footprint classes each read as, and what its readers answer from
 * it. `footprint-agreement.test.ts` holds the classes to what steps read.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'

const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, stock: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({
  lines: Lines,
  plain: Schema.Array(Line),
  open: Schema.Boolean,
  limit: Schema.Int,
  mode: Schema.Literals(['a', 'b']),
})
const ById = Schema.Struct({ id: Schema.String })
const $ = Path.from(State)
const env = { state: State }

const format = (places: ReadonlyArray<Graph.Place>): ReadonlyArray<string> =>
  places.map(place => Path.format(Graph.segmentsOf(place)))
const readsOver = <Shape extends Readonly<Record<string, Schema.Top>>>(
  expr: Expr.Expr<NoInfer<Path.EnvOf<Shape>>, unknown>,
  over: Shape,
) => {
  const found = Graph.readsOf(expr, over)
  return { must: format(found.must), may: Option.map(found.may, format) }
}
const reads = (expr: Expr.Expr<Path.EnvOf<{ state: typeof State; input: typeof ById }>, unknown>) =>
  readsOver(expr, { state: State, input: ById })

describe('the class of a read', () => {
  it('is must for every operand, and may for a branch or a case', () => {
    expect(
      reads(
        Expr.in(env, ({ state }) =>
          Expr.when(state.open, { then: Num.add(state.limit, 1), else: 0 }),
        ),
      ),
    ).toEqual({ must: ['state.open'], may: Option.some(['state.limit']) })
    expect(
      reads(Expr.in(env, ({ state }) => Expr.match(state.mode, { a: state.limit, b: 0 }))),
    ).toEqual({ must: ['state.mode'], may: Option.some(['state.limit']) })
  })

  it('takes the branch a literal condition names, and reads the other never', () => {
    expect(
      reads(Expr.in(env, ({ state }) => Expr.when(true, { then: state.limit, else: state.open }))),
    ).toEqual({ must: ['state.limit'], may: Option.some([]) })
  })

  it('is must of every element for a fold that asks every one, and may for one that stops', () => {
    expect(reads(Expr.in(env, ({ state }) => Arr.sum(state.plain, row => row.qty)))).toEqual({
      must: ['state.plain.*.qty'],
      may: Option.some([]),
    })
    expect(
      reads(Expr.in(env, ({ state }) => Arr.any(state.plain, row => Ord.gt(row.qty, state.limit)))),
    ).toEqual({ must: [], may: Option.some(['state.plain.*.qty', 'state.limit']) })
  })

  it('reads an enclosing element in an inner body on some evaluations only', () => {
    const Orders = Schema.Struct({
      orders: Schema.Array(
        Schema.Struct({ off: Schema.Int, items: Schema.Array(Schema.Struct({ qty: Schema.Int })) }),
      ),
    })
    expect(
      readsOver(
        Expr.in({ state: Orders }, ({ state }) =>
          Arr.sum(state.orders, order =>
            Arr.sum(order.items, item => Num.add(item.qty, order.off)),
          ),
        ),
        { state: Orders },
      ),
    ).toEqual({
      must: ['state.orders.*.items.*.qty'],
      may: Option.some(['state.orders.*.off']),
    })
  })

  it('reads which elements there are where a body reads none of its element', () => {
    expect(reads(Expr.in(env, ({ state }) => Arr.count(state.plain, () => true)))).toEqual({
      must: ['state.plain'],
      may: Option.some([]),
    })
  })

  it('narrows reads to the matching row only for a declared key', () => {
    const found = Graph.readsOf(
      Expr.in({ state: State, input: ById }, ({ state, input }) =>
        Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
      ),
      { state: State, input: ById },
    )
    expect(found.must).toEqual([])
    const may = Option.getOrThrow(found.may)
    const row = may[1]?.[2]
    expect(typeof row === 'object' && Graph.Dynamic.$is('Key')(row) && row.field).toBe('id')
    expect(may).toEqual([
      ['input', 'id'],
      ['state', 'lines', row, 'id'],
      ['state', 'lines', row, 'qty'],
      ['state', 'lines', row, 'stock'],
    ])
    // Formatting would render both a key and EVERY as "*".
    const plain = Graph.readsOf(
      Expr.in({ state: State, input: ById }, ({ state, input }) =>
        Arr.any(state.plain, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
      ),
      { state: State, input: ById },
    )
    expect(Option.getOrThrow(plain.may)).toEqual([
      ['state', 'plain', Path.EVERY, 'id'],
      ['input', 'id'],
      ['state', 'plain', Path.EVERY, 'qty'],
      ['state', 'plain', Path.EVERY, 'stock'],
    ])
  })

  it('is unknown under an opaque term that declares no reads, and may under one that does', () => {
    const blind = Expr.opaque({ name: 'blind' }, () => 1)
    expect(Graph.readsOf(blind, env).may).toEqual(Option.none())
    expect(Graph.exact(Graph.readsOf(blind, env))).toBe(false)
    const declared = Expr.opaque({ name: 'declared', reads: [$.limit] }, () => 1)
    const found = Graph.readsOf(declared, State)
    expect({ must: found.must, may: found.may }).toEqual({
      must: [],
      may: Option.some([['limit']]),
    })
  })

  it('is not made unknown by a custom operation, which is handed its operands', () => {
    const double = Operation.define({
      id: 'footprint.double',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    expect(reads(Expr.in(env, ({ state }) => double(state.limit)))).toEqual({
      must: ['state.limit'],
      may: Option.some([]),
    })
  })
})

const Add = Transition.make({
  state: State,
  input: ById,
  when: ({ state, input }) =>
    Bool.and(
      state.open,
      Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
    ),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
  ],
})
const Close = Transition.make({
  state: State,
  input: Schema.Struct({}),
  when: ({ state }) => state.open,
  apply: ({ state }) => [Transition.set(state.open, false)],
})

describe('a transition’s footprint', () => {
  it('is found once, and a machine carries it by tag', () => {
    expect(Transition.footprint(Add)).toBe(Transition.footprint(Add))
    const machine = Machine.make({ state: State, transitions: { Add, Close } })
    const byTag = Graph.footprints(machine)
    expect(byTag.Add).toBe(Transition.footprint(machine.transitions.Add))
    expect(byTag.Add).toEqual(Transition.footprint(Add))
  })

  it('names the state paths an arm writes without walking what it reads', () => {
    const machine = Machine.make({ state: State, transitions: { Add, Close } })
    const byTag = Graph.writes(machine)
    expect(byTag).toEqual({
      Add: [['lines', '*', 'qty']],
      Close: [['open']],
    })
    for (const tag of ['Add', 'Close'] as const) {
      expect(byTag[tag]).toEqual(
        Graph.writePaths(Graph.ofState(Graph.footprints(machine)[tag]).writes),
      )
    }
  })

  it('reads its guard on every step, and is exact where nothing else is read', () => {
    const close = Transition.footprint(Close)
    expect(close).toEqual({
      reads: { root: Graph.Root.Env, must: [['state', 'open']], may: Option.some([]) },
      writes: { root: Graph.Root.Env, must: [['state', 'open']], may: [] },
    })
    expect(Graph.exact(close.reads)).toBe(true)
    expect(Graph.exact(Transition.footprint(Add).reads)).toBe(false)
  })

  it('reads a record’s fields where its condition holds', () => {
    const Noted = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Noted', { at: state.limit }, { when: state.open })],
    })
    expect(Transition.footprint(Noted).reads).toEqual({
      root: Graph.Root.Env,
      must: [['state', 'open']],
      may: Option.some([['state', 'limit']]),
    })
  })

  it('writes the field a patch sets of the row its key finds', () => {
    const [qty] = Transition.footprint(Add).writes.may
    expect(Graph.segmentsOf(qty!)).toEqual(['state', 'lines', '*', 'qty'])
    expect(Transition.footprint(Add).writes.must).toEqual([])
  })

  it('reads every part of every key to check uniqueness when a patch changes one part', () => {
    const Row = Schema.Struct({ warehouse: Schema.Int, product: Schema.Int, qty: Schema.Int })
    const rows = Arr.keyed(
      Row,
      Key.by(row => ({ site: row.warehouse, sku: row.product })),
    )
    const Move = Transition.make({
      state: Schema.Struct({ rows }),
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, { site: 1, sku: 2 }, () => ({ warehouse: 3 })),
      ],
    })
    const reads = Option.getOrThrow(Transition.footprint(Move).reads.may)
    expect(reads.filter(place => place[2] === Path.EVERY)).toEqual([
      ['state', 'rows', Path.EVERY, 'warehouse'],
      ['state', 'rows', Path.EVERY, 'product'],
    ])
  })
})

describe('Graph.access', () => {
  const add = Graph.ofState(Transition.footprint(Add))
  it('says how a typed path is read', () => {
    expect(Graph.access(add.reads, $.open, State)._tag).toBe('Must')
    expect(Graph.access(add.reads, $.lines, State)._tag).toBe('May')
    expect(Graph.access(add.reads, $.limit, State)._tag).toBe('Untouched')
    const blind = Graph.readsOf(
      Expr.opaque({ name: 'blind' }, () => 1),
      State,
    )
    expect(Graph.access(blind, $.limit, State)._tag).toBe('Unknown')
  })

  it('reads a field of every element where a fold asks each one', () => {
    const total = Graph.readsOf(
      Expr.in(env, ({ state }) => Arr.sum(state.plain, row => row.qty)),
      env,
    )
    expect(Graph.access(total, Path.forEnv(env).state.plain, env)._tag).toBe('Must')
  })
})

describe('Graph.disjoint', () => {
  const PatchA = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.lines, 'a', () => ({ qty: 1 }))],
  })
  const ReadB = Graph.readsOf(
    Expr.in({ state: State }, ({ state }) =>
      Arr.find(
        state.lines,
        row => Eq.is(row.id, 'b'),
        row => row.qty,
      ),
    ),
    env,
  )

  it('keeps apart two rows whose keys are known and differ', () => {
    expect(Graph.disjoint(Transition.footprint(PatchA).writes, ReadB)).toBe(true)
  })

  it('does not keep apart rows whose keys are known only when a step runs', () => {
    expect(Graph.disjoint(Transition.footprint(Add).writes, ReadB)).toBe(false)
  })

  it('keeps apart a write and a read of another field, and never unknown reads', () => {
    const limit = Graph.readsOf(
      Expr.in({ state: State }, ({ state }) => state.limit),
      env,
    )
    expect(Graph.disjoint(Transition.footprint(Close).writes, limit)).toBe(true)
    expect(
      Graph.disjoint(
        Transition.footprint(Close).writes,
        Graph.readsOf(
          Expr.in({ state: State }, ({ state }) => state.open),
          env,
        ),
      ),
    ).toBe(false)
    const blind = Graph.readsOf(
      Expr.opaque({ name: 'blind' }, () => 1),
      env,
    )
    expect(Graph.disjoint(Transition.footprint(Close).writes, blind)).toBe(false)
  })
})
