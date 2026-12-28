/**
 * Regression tests and seeded footprint soundness property for the machine
 * core review (2026-12-06): H1, H3 (nullable `when` + `Machine.states`
 * `.choose`), H6, H8, H9, H10, M3, M4, M5, L1.
 * `pnpm mutate packages/metakit/test/machine-core-review.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, expectTypeOf, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { RecItem, RecItems, emittedRows, expectEmittedRows } from './support/emittedKeyed.js'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import * as Relation from '@doeixd/metakit/relation'
import { wrap } from '../src/ops/core.js'
import { evalNode } from '../src/ops/eval.js'
import { variantChecks } from '../src/variantWrite.js'
import { readsAt } from './footprintRoots.js'

// ---------------------------------------------------------------------------
// H1 & M4: Footprint soundness (whole-row folds, filtered/derived list folds,
// scalar key renames, If-selected list condition Must, and seeded property)
// ---------------------------------------------------------------------------
describe('H1 & M4: Footprint soundness and provenance separation', () => {
  const Line = Schema.Struct({
    id: Schema.String,
    qty: Schema.Int,
    price: Schema.Int,
    tag: Schema.String,
  })
  const Lines = Arr.keyed(Line, e => e.id)

  const NumLine = Schema.Struct({ id: Schema.Number, qty: Schema.Int })
  const NumLines = Arr.keyed(NumLine, e => e.id)

  const GridRow = Schema.Struct({
    tenant: Text.wellFormed,
    sku: Text.wellFormed,
    qty: Schema.Int,
  })
  const Grid = Arr.keyed(
    GridRow,
    Key.by(e => [e.tenant, e.sku] as const),
  )

  const PlacedSub = Schema.Struct({ x: Schema.Int })
  const PlacedRow = Schema.Struct({
    id: Text.wellFormed,
    sub: Schema.NullOr(PlacedSub),
    other: Schema.Int,
  })
  const PlacedRows = Arr.keyed(PlacedRow, r => r.id)
  const OrderLine = Schema.Struct({ qty: Schema.Int })
  const OrderLines = Relation.make('lines', OrderLine, { cardinality: 'many' })
  const Order = Schema.Struct({ id: Text.wellFormed })
  const makeOrder = (id: string, qty: number): typeof Order.Type =>
    Relation.withRows({ id }, OrderLines, [{ qty }])

  const FpState = Schema.Struct({
    lines: Lines,
    listA: Lines,
    listB: Lines,
    numLines: NumLines,
    grid: Grid,
    placedRows: PlacedRows,
    orders: Schema.Tuple([Order, Order]),
    minQty: Schema.Int,
    useA: Schema.Boolean,
    other: Schema.Int,
    board: Schema.Tuple([Schema.Int, Schema.Int]),
  })
  type FpStateValue = typeof FpState.Type

  const $ = Path.forEnv({ state: FpState })

  const fp0: FpStateValue = {
    lines: Keyed.make(Lines, [
      { id: 'a', qty: 2, price: 10, tag: 'x' },
      { id: 'b', qty: 0, price: 20, tag: 'y' },
      { id: '\uFFFD', qty: 3, price: 30, tag: 'z' },
    ]),
    listA: Keyed.make(Lines, [{ id: 'a', qty: 1, price: 5, tag: 'a' }]),
    listB: Keyed.make(Lines, [{ id: 'a', qty: 1, price: 50, tag: 'b' }]),
    numLines: Keyed.make(NumLines, [
      { id: 0, qty: 10 },
      { id: 1, qty: 20 },
    ]),
    grid: Keyed.make(Grid, [
      { tenant: 't1', sku: 's1', qty: 5 },
      { tenant: 't1', sku: 's2', qty: 8 },
    ]),
    placedRows: Keyed.make(PlacedRows, [
      { id: 'a', sub: { x: 1 }, other: 0 },
      { id: 'b', sub: { x: 2 }, other: 0 },
    ]),
    orders: [makeOrder('o1', 10), makeOrder('o2', 20)],
    minQty: 1,
    useA: true,
    other: 0,
    board: [1, 2],
  }

  const PatchAPrice = Transition.make({
    state: FpState,
    input: Schema.Struct({ price: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, 'a', () => ({ price: input.price })),
    ],
  })
  const PatchBPrice = Transition.make({
    state: FpState,
    input: Schema.Struct({ price: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, 'b', () => ({ price: input.price })),
    ],
  })
  const PatchAQty = Transition.make({
    state: FpState,
    input: Schema.Struct({ qty: Schema.Int }),
    apply: ({ state, input }) => [Transition.patch(state.lines, 'a', () => ({ qty: input.qty }))],
  })
  const PatchBTag = Transition.make({
    state: FpState,
    input: Schema.Struct({ tag: Schema.String }),
    apply: ({ state, input }) => [Transition.patch(state.lines, 'b', () => ({ tag: input.tag }))],
  })
  const PatchARenameOnlyId = Transition.make({
    state: FpState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.lines, 'a', () => ({ id: 'renamed' }))],
  })
  const SetMinQty = Transition.make({
    state: FpState,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.minQty, input.v)],
  })
  const ToggleUseA = Transition.make({
    state: FpState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.useA, Bool.not(state.useA))],
  })
  const PatchListAPrice = Transition.make({
    state: FpState,
    input: Schema.Struct({ price: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.listA, 'a', () => ({ price: input.price })),
    ],
  })

  const assertSound = <I>(
    tx: Transition.Transition<FpStateValue, I>,
    input: I,
    expr: Expr.Expr<{ readonly state: FpStateValue }, unknown>,
    expectedDisjoint: boolean,
  ) => {
    const fp = Transition.footprint(tx)
    const reads = Graph.readsOf(expr, { state: FpState })
    const disj = Graph.disjoint(fp.writes, reads)
    const stepped = Result.getOrThrow(Transition.step(tx, fp0, input))
    const before = Expr.evalResult(expr, { state: fp0 })
    const after = Expr.evalResult(expr, { state: stepped.state })
    if (disj) {
      expect(after).toEqual(before)
    }
    expect(disj).toBe(expectedDisjoint)
  }

  it('whole-row folds (byKey, find, keep) report whole-row reads and keep disjoint keys apart', () => {
    assertSound(PatchAPrice, { price: 99 }, Arr.byKey($.state.lines, 'a'), false)
    assertSound(PatchAQty, { qty: 99 }, Arr.byKey($.state.lines, 'a'), false)
    assertSound(PatchBPrice, { price: 99 }, Arr.byKey($.state.lines, 'a'), true)
    assertSound(
      PatchAPrice,
      { price: 99 },
      Arr.find($.state.lines, e => Ord.gt(e.qty, 0)),
      false,
    )
    assertSound(
      PatchAPrice,
      { price: 99 },
      Arr.keep($.state.lines, e => Ord.gt(e.qty, 0)),
      false,
    )
    // Negated-pin keep returns every row EXCEPT 'a', so patching row 'b' changes it.
    assertSound(
      PatchBPrice,
      { price: 99 },
      Arr.keep($.state.lines, e => Bool.not(Eq.is(e.id, 'a'))),
      false,
    )
  })

  it('a patch used as a value reads the row fields it carries through', () => {
    const expr = PatchAQty.writes[0]!.value
    const stepped = Result.getOrThrow(Transition.step(PatchAPrice, fp0, { price: 99 }))
    const valueAt = (state: FpStateValue) =>
      Expr.evalResult(expr, { state, input: { qty: 4 }, supplied: {} })
    expect(valueAt(stepped.state)).not.toEqual(valueAt(fp0))
    expect(
      Graph.disjoint(
        Transition.footprint(PatchAPrice).writes,
        Graph.readsOf(expr, {
          state: FpState,
          input: Option.getOrThrow(PatchAQty.inputSchema),
          supplied: Schema.Struct({}),
        }),
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        Transition.footprint(PatchAPrice).writes,
        Transition.footprint(PatchAQty).reads,
      ),
    ).toBe(true)
  })

  it('folds over keep, double keep, If, and Arr.with separate dependencies from element provenance', () => {
    const keptPositive = Arr.keep($.state.lines, e => Ord.gt(e.qty, 0))
    const sumOverKeep = Arr.sum(keptPositive, e => e.price)
    assertSound(PatchAPrice, { price: 99 }, sumOverKeep, false)
    assertSound(PatchAQty, { qty: 0 }, sumOverKeep, false)
    // Field precision is preserved: writing an unread field `tag` stays disjoint.
    assertSound(PatchBTag, { tag: 'new' }, sumOverKeep, true)

    const keptMinQty = Arr.keep($.state.lines, e => Ord.gt(e.qty, $.state.minQty))
    const sumOverKeepOuter = Arr.sum(keptMinQty, e => e.price)
    assertSound(PatchAPrice, { price: 99 }, sumOverKeepOuter, false)
    assertSound(SetMinQty, { v: 10 }, sumOverKeepOuter, false)

    const anyOverKeep = Arr.any(keptPositive, e => Ord.gt(e.price, 50))
    assertSound(PatchAPrice, { price: 99 }, anyOverKeep, false)

    const keptDouble = Arr.keep(keptPositive, e => Ord.gt(e.price, 5))
    const doubleKeep = Arr.sum(keptDouble, e => e.price)
    assertSound(PatchAPrice, { price: 99 }, doubleKeep, false)

    const withReplaced = Arr.with($.state.lines, 1, { id: 'z', qty: 1, price: 1, tag: 'z' })
    const sumOverWith = Arr.sum(withReplaced, e => e.price)
    assertSound(PatchAPrice, { price: 99 }, sumOverWith, false)
    assertSound(PatchBTag, { tag: 'new' }, sumOverWith, true)
  })

  it('M4: scalar key rename writes old and new keys (widening when dynamic) and If-selected list keeps condition Must', () => {
    const fpRename = Graph.ofState(Transition.footprint(PatchARenameOnlyId))
    expect(fpRename.writes.must).toEqual([])
    expect(fpRename.writes.may).toHaveLength(2)
    expect(
      fpRename.writes.may.every(
        place =>
          place.length === 2 &&
          place[0] === 'lines' &&
          typeof place[1] !== 'string' &&
          Graph.Dynamic.$is('Key')(place[1]!),
      ),
    ).toBe(true)
    const PatchARenameDynamic = Transition.make({
      state: FpState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.lines, 'a', e => ({ id: e.tag }))],
    })
    expect(Graph.ofState(Transition.footprint(PatchARenameDynamic)).writes.must).toContainEqual([
      'lines',
    ])
    assertSound(
      PatchARenameOnlyId,
      {},
      Arr.find(
        $.state.lines,
        e => Eq.is(e.id, 'a'),
        e => e.price,
      ),
      false,
    )
    assertSound(PatchARenameOnlyId, {}, Arr.byKey($.state.lines, 'renamed'), false)
    assertSound(PatchARenameOnlyId, {}, Arr.byKey($.state.lines, 'b'), true)

    const condSum = Arr.sum(
      Expr.when($.state.useA, { then: $.state.listA, else: $.state.listB }),
      e => e.price,
    )
    assertSound(ToggleUseA, {}, condSum, false)
    assertSound(PatchListAPrice, { price: 99 }, condSum, false)
    expect(
      Graph.Access.$is('Must')(
        Graph.access(Graph.readsOf(condSum, { state: FpState }), $.state.useA, {
          state: FpState,
        }),
      ),
    ).toBe(true)
  })

  const folder = join(import.meta.dirname, `.lowered-machine-core-${process.pid}`)
  mkdirSync(folder, { recursive: true })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  it('seeded soundness property: Footprint.disjoint === true never misses a value change across generated writes and derived terms', async () => {
    // Deterministic PRNG (mulberry32)
    let seed = 0x20261206
    const nextInt = (max: number): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % max
    }

    const keys = ['a', 'b', 'c'] as const
    const makeState = (): FpStateValue => ({
      lines: Keyed.make(
        Lines,
        keys.map(id => ({
          id,
          qty: nextInt(5),
          price: 1 + nextInt(40),
          tag: id === 'a' ? 'hot' : 'cold',
        })),
      ),
      listA: Keyed.make(Lines, [{ id: 'a', qty: nextInt(4), price: 5 + nextInt(20), tag: 'a' }]),
      listB: Keyed.make(Lines, [{ id: 'a', qty: nextInt(4), price: 15 + nextInt(20), tag: 'b' }]),
      numLines: Keyed.make(NumLines, [
        { id: 0, qty: nextInt(10) },
        { id: 1, qty: nextInt(10) },
      ]),
      grid: Keyed.make(Grid, [
        { tenant: 't1', sku: 's1', qty: nextInt(10) },
        { tenant: 't1', sku: 's2', qty: nextInt(10) },
      ]),
      placedRows: Keyed.make(PlacedRows, [
        { id: 'a', sub: nextInt(3) === 0 ? null : { x: nextInt(10) }, other: nextInt(10) },
        { id: 'b', sub: { x: nextInt(10) }, other: nextInt(10) },
      ]),
      orders: [makeOrder('o1', 1 + nextInt(20)), makeOrder('o2', 20 + nextInt(20))],
      minQty: nextInt(4),
      useA: nextInt(2) === 0,
      other: nextInt(10),
      board: [nextInt(10), nextInt(10)],
    })

    const SetOther = Transition.make({
      state: FpState,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.other, input.v)],
    })
    const RemoveC = Transition.make({
      state: FpState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.lines, 'c')],
    })
    const InsertD = Transition.make({
      state: FpState,
      input: Schema.Struct({ price: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.insert(state.lines, { id: 'd', qty: 2, price: input.price, tag: 'd' }),
      ],
    })
    const SetBoard0 = Transition.make({
      state: FpState,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.setAt(state.board, 0, input.v)],
    })
    const PatchGridS1 = Transition.make({
      state: FpState,
      input: Schema.Struct({ qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.grid, ['t1', 's1'] as const, () => ({ qty: input.qty })),
      ],
    })
    const PatchGridRename = Transition.make({
      state: FpState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.grid, ['t1', 's1'] as const, () => ({ sku: 's9' })),
      ],
    })
    const PlacedChild = Machine.make({
      state: PlacedRow,
      transitions: {
        SetSubX: Transition.make({
          state: PlacedRow,
          input: Schema.Struct({ v: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.sub.x, input.v)],
        }),
        ClearSub: Transition.make({
          state: PlacedRow,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub, null)],
        }),
      },
    })
    const PlacedParent = Machine.make({
      state: FpState,
      transitions: { ...Machine.each(Path.from(FpState).placedRows, PlacedChild).transitions },
    })
    const PlacedSetSubX = PlacedParent.transitions.SetSubX
    const LiftedPlacedSetSubX = Transition.lift(
      Path.make<FpStateValue, FpStateValue>([]),
      PlacedSetSubX,
      { state: FpState },
    )
    const PlacedClearSub = PlacedParent.transitions.ClearSub
    const SetOrder0 = Transition.make({
      state: FpState,
      input: Schema.Struct({ order: Order }),
      apply: ({ state, input }) => [Transition.set(state.orders[0], input.order)],
    })
    const MoveGrid = Transition.make({
      state: FpState,
      input: Schema.Struct({
        key: Schema.Tuple([Schema.String, Schema.String]),
        to: Schema.Number,
      }),
      apply: ({ state, input }) => [Transition.move(state.grid, input.key, input.to)],
    })
    const compiledMoveGrid = Compile.transition(MoveGrid)
    const moveSourceFile = join(folder, 'move-grid.mjs')
    writeFileSync(moveSourceFile, Compile.source(compiledMoveGrid))
    const moveMod: { readonly default: typeof compiledMoveGrid } = await import(
      pathToFileURL(moveSourceFile).href
    )
    const loweredMoveGrid = moveMod.default

    const KeyedBox = Schema.Struct({ items: RecItems })
    const RecBoxState = Schema.Struct({ x: Schema.Int })
    const EmitRecKeyed = Transition.make({
      state: RecBoxState,
      input: Schema.Struct({ items: Schema.Array(RecItem), n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
      emits: ({ input }) => [
        Transition.emit('KeyedBox', { box: Rec.make(KeyedBox, { items: input.items }) }),
      ],
    })
    const compiledEmitRecKeyed = Compile.transition(EmitRecKeyed)
    const recSourceFile = join(folder, 'rec-keyed.mjs')
    writeFileSync(recSourceFile, Compile.source(compiledEmitRecKeyed))
    const recMod: { readonly default: typeof compiledEmitRecKeyed } = await import(
      pathToFileURL(recSourceFile).href
    )
    const loweredEmitRecKeyed = recMod.default

    const transitions: ReadonlyArray<{
      readonly name: string
      readonly run: (
        state: FpStateValue,
      ) => readonly [
        Graph.Writes,
        Result.Result<Transition.StepResult<FpStateValue, never>, Transition.Refused>,
      ]
    }> = [
      {
        name: 'PatchAPrice',
        run: s => [
          Transition.footprint(PatchAPrice).writes,
          Transition.step(PatchAPrice, s, { price: 50 + nextInt(50) }),
        ],
      },
      {
        name: 'PatchBPrice',
        run: s => [
          Transition.footprint(PatchBPrice).writes,
          Transition.step(PatchBPrice, s, { price: 50 + nextInt(50) }),
        ],
      },
      {
        name: 'PatchAQty',
        run: s => [
          Transition.footprint(PatchAQty).writes,
          Transition.step(PatchAQty, s, { qty: nextInt(6) }),
        ],
      },
      {
        name: 'PatchBTag',
        run: s => [
          Transition.footprint(PatchBTag).writes,
          Transition.step(PatchBTag, s, { tag: `t${nextInt(5)}` }),
        ],
      },
      {
        name: 'PatchARenameOnlyId',
        run: s => [
          Transition.footprint(PatchARenameOnlyId).writes,
          Transition.step(PatchARenameOnlyId, s, {}),
        ],
      },
      {
        name: 'SetMinQty',
        run: s => [
          Transition.footprint(SetMinQty).writes,
          Transition.step(SetMinQty, s, { v: nextInt(5) }),
        ],
      },
      {
        name: 'ToggleUseA',
        run: s => [Transition.footprint(ToggleUseA).writes, Transition.step(ToggleUseA, s, {})],
      },
      {
        name: 'PatchListAPrice',
        run: s => [
          Transition.footprint(PatchListAPrice).writes,
          Transition.step(PatchListAPrice, s, { price: 1 + nextInt(99) }),
        ],
      },
      {
        name: 'SetOther',
        run: s => [
          Transition.footprint(SetOther).writes,
          Transition.step(SetOther, s, { v: nextInt(99) }),
        ],
      },
      {
        name: 'RemoveC',
        run: s => [Transition.footprint(RemoveC).writes, Transition.step(RemoveC, s, {})],
      },
      {
        name: 'InsertD',
        run: s => [
          Transition.footprint(InsertD).writes,
          Transition.step(InsertD, s, { price: 1 + nextInt(50) }),
        ],
      },
      {
        name: 'SetBoard0',
        run: s => [
          Transition.footprint(SetBoard0).writes,
          Transition.step(SetBoard0, s, { v: nextInt(50) }),
        ],
      },
      {
        name: 'PatchGridS1',
        run: s => [
          Transition.footprint(PatchGridS1).writes,
          Transition.step(PatchGridS1, s, { qty: nextInt(50) }),
        ],
      },
      {
        name: 'PatchGridRename',
        run: s => [
          Transition.footprint(PatchGridRename).writes,
          Transition.step(PatchGridRename, s, {}),
        ],
      },
      {
        name: 'PlacedSetSubX',
        run: s => [
          Transition.footprint(PlacedSetSubX).writes,
          Transition.step(PlacedSetSubX, s, { id: 'a', v: 10 + nextInt(20) }),
        ],
      },
      {
        name: 'PlacedClearSub',
        run: s => [
          Transition.footprint(PlacedClearSub).writes,
          Transition.step(PlacedClearSub, s, { id: 'a' }),
        ],
      },
      {
        name: 'SetOrder0',
        run: s => [
          Transition.footprint(SetOrder0).writes,
          Transition.step(SetOrder0, s, { order: makeOrder('oX', 50 + nextInt(50)) }),
        ],
      },
      {
        name: 'MoveGrid',
        run: s => [
          Transition.footprint(MoveGrid).writes,
          Transition.step(MoveGrid, s, { key: ['t1', 's1'], to: nextInt(2) }),
        ],
      },
    ]

    const keptPos = Arr.keep($.state.lines, e => Ord.gt(e.qty, 0))
    const keptMin = Arr.keep($.state.lines, e => Ord.gt(e.qty, $.state.minQty))
    const keptDouble = Arr.keep(keptPos, e => Ord.gt(e.price, 10))
    const withZero = Arr.with($.state.lines, 0, { id: 'z', qty: 1, price: 7, tag: 'z' })

    const derivedTerms: ReadonlyArray<{
      readonly name: string
      readonly expr: Expr.Expr<{ readonly state: FpStateValue }, unknown>
    }> = [
      { name: 'byKey(a)', expr: Arr.byKey($.state.lines, 'a') },
      { name: 'byKey(b)', expr: Arr.byKey($.state.lines, 'b') },
      { name: 'byKey(renamed)', expr: Arr.byKey($.state.lines, 'renamed') },
      { name: 'find(qty>1)', expr: Arr.find($.state.lines, e => Ord.gt(e.qty, 1)) },
      {
        name: 'find(id=b).price',
        expr: Arr.find(
          $.state.lines,
          e => Eq.is(e.id, 'b'),
          e => e.price,
        ),
      },
      { name: 'keep(qty>0)', expr: keptPos },
      {
        name: 'keep(id!=a)',
        expr: Arr.keep($.state.lines, e => Bool.not(Eq.is(e.id, 'a'))),
      },
      { name: 'sum(keep(qty>0), price)', expr: Arr.sum(keptPos, e => e.price) },
      { name: 'sum(keep(qty>minQty), price)', expr: Arr.sum(keptMin, e => e.price) },
      { name: 'any(keep(qty>0), price>25)', expr: Arr.any(keptPos, e => Ord.gt(e.price, 25)) },
      { name: 'every(keep(qty>0), price>10)', expr: Arr.every(keptPos, e => Ord.gt(e.price, 10)) },
      { name: 'count(keep(qty>minQty))', expr: Arr.count(keptMin) },
      { name: 'doubleKeep(sum price)', expr: Arr.sum(keptDouble, e => e.price) },
      {
        name: 'sum(If(useA, listA, listB), price)',
        expr: Arr.sum(
          Expr.when($.state.useA, { then: $.state.listA, else: $.state.listB }),
          e => e.price,
        ),
      },
      { name: 'sum(with(lines, 0, z), price)', expr: Arr.sum(withZero, e => e.price) },
      { name: 'grid byKey(t1,s1)', expr: Arr.byKey($.state.grid, ['t1', 's1'] as const) },
      { name: 'grid byKey(t1,s2)', expr: Arr.byKey($.state.grid, ['t1', 's2'] as const) },
      { name: 'other', expr: $.state.other },
      { name: 'board[0]', expr: $.state.board[0] },
      { name: 'board[1]', expr: $.state.board[1] },
      {
        name: 'find(placedRows, id=a).sub.x',
        expr: Arr.find(
          $.state.placedRows,
          r => Eq.is(r.id, 'a'),
          r => r.sub.x,
        ),
      },
      {
        name: 'Related.sum(Arr.at(orders, 0), lines.qty)',
        expr: Relation.sum(Arr.at($.state.orders, 0), OrderLines, l => l.qty),
      },
      {
        name: 'Related.sum(If(useA, orders[0], orders[1]), lines.qty)',
        expr: Relation.sum(
          Expr.when($.state.useA, { then: $.state.orders[0], else: $.state.orders[1] }),
          OrderLines,
          l => l.qty,
        ),
      },
    ]

    const placedSetSubXReads = Transition.footprint(PlacedSetSubX).reads
    const liftedPlacedSetSubXReads = Transition.footprint(LiftedPlacedSetSubX).reads
    const placedWriteExpr = wrap<
      {
        readonly state: FpStateValue
        readonly input: { readonly id: string; readonly v: number }
      },
      ReadonlyArray<typeof PlacedRow.Type>
    >(PlacedSetSubX.writes[0]!.value.node)
    const findOverPlacedWrite = Arr.find(
      placedWriteExpr,
      r => Eq.is(r.id, 'b'),
      r => r.id,
    )
    const findOverPlacedReads = Graph.readsOf(findOverPlacedWrite, {
      state: FpState,
      input: Schema.Struct({ id: Schema.String, v: Schema.Number }),
    })
    const findOverPlacedFlat = readsAt(Graph.Root.Env, Expr.reads(findOverPlacedWrite))
    const moveProbeInputs: ReadonlyArray<{
      readonly key: readonly [string, string]
      readonly to: number
    }> = [
      { key: ['t1', 's1'], to: 1 },
      { key: ['t1', 's1'], to: 1e20 },
      { key: ['t1', 's1'], to: Number.NaN },
      { key: ['t1\0', 's1'], to: 0 },
    ]

    // What a term reads is worked out once, and what it answers before a step once a trial.
    const terms = derivedTerms.map(term => ({
      ...term,
      reads: Graph.readsOf(term.expr, { state: FpState }),
      flat: readsAt(Graph.Root.Env, Expr.reads(term.expr)),
    }))
    const placedInput = { id: 'a', v: 7 }
    const placedIdOver = (state: FpStateValue) =>
      evalNode(findOverPlacedWrite.node, { state, input: placedInput, supplied: {} })

    let checked = 0
    let disjointChecked = 0
    let flatDisjointChecked = 0
    let placedStepDisjointChecked = 0
    let liftedPlacedDisjointChecked = 0
    let placedWriteFoldChecked = 0
    let compiledMoveChecked = 0
    let compiledRecKeyedChecked = 0
    for (let trial = 0; trial < 20; trial++) {
      const state = makeState()
      const moveInput = moveProbeInputs[trial % moveProbeInputs.length]!
      const moveState = trial % 4 === 3 ? { ...state, grid: Keyed.empty(Grid) } : state
      const inProcMove = compiledMoveGrid(moveState, moveInput)
      const loweredMove = loweredMoveGrid(moveState, moveInput)
      expect(loweredMove.ok).toBe(inProcMove.ok)
      if (!inProcMove.ok && !loweredMove.ok) {
        const reason = (why: Compile.Why) =>
          why._tag === 'Evaluation' ? why.refusal.reason : why._tag
        expect(reason(loweredMove.why)).toBe(reason(inProcMove.why))
      } else if (inProcMove.ok && loweredMove.ok) {
        expect(loweredMove.writes).toEqual(inProcMove.writes)
      }
      compiledMoveChecked++

      const recInput = { items: emittedRows(trial), n: trial }
      const inProcRec = compiledEmitRecKeyed({ x: 0 }, recInput)
      const loweredRec = loweredEmitRecKeyed({ x: 0 }, recInput)
      if (!inProcRec.ok || !loweredRec.ok) throw Error('the emitted record is a term')
      const reference = Result.getOrThrow(Transition.step(EmitRecKeyed, { x: 0 }, recInput))
      for (const result of [reference, inProcRec, loweredRec]) {
        expectEmittedRows(result.emitted[0]!.box.items, recInput.items)
      }
      expect(loweredRec.writes).toEqual(inProcRec.writes)
      compiledRecKeyedChecked++

      const placedStepsBefore = Result.isSuccess(Transition.step(PlacedSetSubX, state, placedInput))
      const liftedStepsBefore = Result.isSuccess(
        Transition.step(LiftedPlacedSetSubX, state, placedInput),
      )
      const placedIdBefore = placedIdOver(state)
      const answersBefore = terms.map(({ expr }) => Expr.evalResult(expr, { state }))

      for (const tx of transitions) {
        const [writes, stepped] = tx.run(state)
        if (Result.isFailure(stepped)) continue
        const next = stepped.success.state
        if (Graph.disjoint(writes, placedSetSubXReads)) {
          placedStepDisjointChecked++
          const afterPlaced = Transition.step(PlacedSetSubX, next, placedInput)
          expect(Result.isSuccess(afterPlaced)).toBe(placedStepsBefore)
        }
        if (Graph.disjoint(writes, liftedPlacedSetSubXReads)) {
          liftedPlacedDisjointChecked++
          const afterLifted = Transition.step(LiftedPlacedSetSubX, next, placedInput)
          expect(Result.isSuccess(afterLifted)).toBe(liftedStepsBefore)
        }
        if (Graph.disjoint(writes, findOverPlacedReads)) {
          placedWriteFoldChecked++
          const placedId = placedIdOver(next)
          expect(Node.isRefusal(placedId)).toBe(Node.isRefusal(placedIdBefore))
          if (!Node.isRefusal(placedIdBefore) && !Node.isRefusal(placedId)) {
            expect(placedId).toStrictEqual(placedIdBefore)
          }
        }
        if (
          Option.isSome(findOverPlacedFlat.may) &&
          !Graph.writesOverlapReads(writes, findOverPlacedFlat)
        ) {
          const placedId = placedIdOver(next)
          expect(Node.isRefusal(placedId)).toBe(Node.isRefusal(placedIdBefore))
        }
        for (const [at, term] of terms.entries()) {
          checked++
          const apart = Graph.disjoint(writes, term.reads)
          const flatApart =
            Option.isSome(term.flat.may) && !Graph.writesOverlapReads(writes, term.flat)
          if (!apart && !flatApart) continue
          const before = answersBefore[at]
          const after = Expr.evalResult(term.expr, { state: next })
          if (apart) {
            disjointChecked++
            expect(after, `unsound skip: ${tx.name} vs ${term.name}`).toStrictEqual(before)
          }
          if (flatApart) {
            flatDisjointChecked++
            expect(after, `unsound flat skip: ${tx.name} vs ${term.name}`).toStrictEqual(before)
          }
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8_000)
    expect(disjointChecked).toBeGreaterThan(4_000)
    expect(flatDisjointChecked).toBeGreaterThan(4_000)
    expect(placedStepDisjointChecked).toBeGreaterThan(250)
    expect(liftedPlacedDisjointChecked).toBeGreaterThan(250)
    expect(placedWriteFoldChecked).toBeGreaterThan(250)
    expect(compiledMoveChecked).toBe(20)
    expect(compiledRecKeyedChecked).toBe(20)
  })
})

// ---------------------------------------------------------------------------
// H3: Machine.phases choose with nullable `when` + Machine.states `.choose`
// ---------------------------------------------------------------------------
describe('H3 & Observation 2: choose with nullable when and Machine.states choose', () => {
  const ChooseState = Schema.Struct({
    phase: Schema.Literals(['Idle', 'High', 'Low']),
    limit: Schema.NullOr(Schema.Int),
    val: Schema.Int,
  })
  const { phase: cp, from: cfrom } = Machine.phases(ChooseState, s => s.phase)

  it('falls through to otherwise when a choose condition evaluates to null (literal phase)', () => {
    const Decide = cfrom(cp.Idle).choose(({ state }) => [
      { when: Ord.gt(state.limit, 10), to: cp.High },
      { otherwise: true, to: cp.Low },
    ])
    const stepped = Result.getOrThrow(
      Transition.step(Decide, { phase: 'Idle', limit: null, val: 0 }, {}),
    )
    expect(Schema.is(ChooseState)(stepped.state)).toBe(true)
    expect(stepped.state.phase).toBe('Low')
    // Edges stay mutually exclusive and exhaustive under null.
    const env = { state: { phase: 'Idle' as const, limit: null, val: 0 }, input: {}, supplied: {} }
    expect(Decide.phaseEdges.edges.map(e => Expr.evaluate(e.when, env))).toEqual([false, true])
  })

  it('falls through to otherwise when a choose condition evaluates to null (tagged union phase)', () => {
    const UnionPhaseState = Schema.Union([
      Schema.TaggedStruct('Idle', { limit: Schema.NullOr(Schema.Int) }),
      Schema.TaggedStruct('High', { limit: Schema.NullOr(Schema.Int) }),
      Schema.TaggedStruct('Low', { limit: Schema.NullOr(Schema.Int) }),
    ])
    const up = Machine.phases(UnionPhaseState, s => s)
    const Decide = up.from(up.phase.Idle).choose(({ variant }) => [
      { when: Ord.gt(variant.limit, 10), to: up.phase.High, with: { limit: 10 } },
      { otherwise: true, to: up.phase.Low, with: { limit: 0 } },
    ])
    const stepped = Result.getOrThrow(Transition.step(Decide, { _tag: 'Idle', limit: null }, {}))
    expect(Schema.is(UnionPhaseState)(stepped.state)).toBe(true)
    expect(stepped.state).toEqual({ _tag: 'Low', limit: 0 })
  })

  it('refuses choose without otherwise when all conditions evaluate to null', () => {
    const Strict = cfrom(cp.Idle).choose(({ state }) => [
      { when: Ord.gt(state.limit, 10), to: cp.High },
    ])
    const refused = Transition.step(Strict, { phase: 'Idle', limit: null, val: 0 }, {})
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
  })

  it('takes the first true alternative without evaluating later conditions', () => {
    const Decide = cfrom(cp.Idle).choose(({ state }) => [
      { when: true, to: cp.High },
      {
        when: Ord.gt(Num.div(10, state.val, { rounding: 'toward-zero' }), 0),
        to: cp.Low,
      },
    ])
    const state: typeof ChooseState.Type = { phase: 'Idle', limit: null, val: 0 }
    const stepped = Result.getOrThrow(Transition.step(Decide, state, {}))
    expect(stepped.state.phase).toBe('High')
    const env = { state, input: {}, supplied: {} }
    expect(Decide.phaseEdges.edges.map(edge => Expr.evaluate(edge.when, env))).toEqual([
      true,
      false,
    ])
  })

  it('checks predicates even when every alternative keeps the state', () => {
    const Decide = cfrom(cp.Idle).choose(({ state }) => [
      { when: Ord.gt(Num.div(10, state.val, { rounding: 'toward-zero' }), 0), to: cp.Idle },
      { otherwise: true, to: cp.Idle },
    ])
    const result = Transition.step(Decide, { phase: 'Idle', limit: null, val: 0 }, {})
    expect(Result.isFailure(result) && result.failure.why._tag).toBe('GuardRefused')
  })

  // These two probes need write equations that the step and compiler can skip.
  describe('untaken branch writes (H3)', () => {
    const State = Schema.Struct({
      phase: Schema.Literals(['Idle', 'High', 'Low']),
      meta: Schema.NullOr(Schema.Struct({ value: Schema.Int })),
      opt: Schema.optional(Schema.Int),
    })
    const { phase, from } = Machine.phases(State, s => s.phase)
    const before: typeof State.Type = { phase: 'Idle', meta: null, opt: undefined }
    const after: typeof State.Type = { ...before, phase: 'Low' }

    it.fails('skips a write under a missing parent', () => {
      const Decide = from(phase.Idle).choose(({ state }) => [
        {
          when: Opt.isSome(state.meta),
          to: phase.High,
          writes: [Transition.set(state.meta.value, 1)],
        },
        { otherwise: true, to: phase.Low },
      ])
      expect(Result.map(Transition.step(Decide, before, {}), step => step.state)).toStrictEqual(
        Result.succeed(after),
      )
    })

    // The untaken branch writes back the null it reads, which keeps the held `undefined` (row 288).
    it('preserves an own optional key holding undefined', () => {
      const Decide = from(phase.Idle).choose(({ state }) => [
        { when: false, to: phase.High, writes: [Transition.set(state.opt, 1)] },
        { otherwise: true, to: phase.Low },
      ])
      expect(Result.map(Transition.step(Decide, before, {}), step => step.state)).toStrictEqual(
        Result.succeed(after),
      )
    })
  })

  it('Machine.states supports first-class .choose with nullable conditions and placed children', () => {
    const Child = Machine.make({
      states: Machine.states({ Ready: { count: Schema.Int } }),
      start: ({ state }) => state.Ready({ count: 0 }),
      transitions: ({ state, from }) => ({
        Tick: from(state.Ready).to(state.Ready, ({ state: s }) => ({ count: Num.add(s.count, 1) })),
      }),
    })
    const Router = Machine.make({
      states: Machine.states({
        Idle: { limit: Schema.NullOr(Schema.Int) },
        High: { child: Child, score: Schema.Int },
        Low: {},
      }),
      start: ({ state }) => state.Idle({ limit: null }),
      transitions: ({ state, from }) => ({
        Route: from(state.Idle).choose(({ state: s }) => [
          { when: Ord.gt(s.limit, 10), to: state.High, with: { score: 100 } },
          { otherwise: true, to: state.Low },
        ]),
      }),
    })
    const toLow = Result.getOrThrow(
      Machine.dispatch(Router, Router.states.Idle({ limit: null }), { _tag: 'Route', input: {} }),
    )
    expect(toLow.state).toEqual({ _tag: 'Low' })

    const toHigh = Result.getOrThrow(
      Machine.dispatch(Router, Router.states.Idle({ limit: 20 }), { _tag: 'Route', input: {} }),
    )
    expect(toHigh.state).toEqual({
      _tag: 'High',
      child: { _tag: 'Ready', count: 0 },
      score: 100,
    })

    const drawn = Machine.diagram(Router)
    expect(drawn).toContain('Idle --> High: Route when')
    expect(drawn).toContain('Idle --> Low: Route otherwise')
  })
})

// ---------------------------------------------------------------------------
// H6: variantChecks on shared fields with differing Schemas
// ---------------------------------------------------------------------------
describe('H6: variantChecks recurses into shared union fields with differing Schemas', () => {
  const SharedFieldUnion = Schema.Struct({
    step: Schema.Union([
      Schema.TaggedStruct('A', { sub: Schema.Struct({ x: Schema.Int }) }),
      Schema.TaggedStruct('B', { sub: Schema.Struct({ y: Schema.Int }) }),
    ]),
  })

  const NestedUnionShared = Schema.Struct({
    step: Schema.Union([
      Schema.TaggedStruct('A', {
        sub: Schema.Union([
          Schema.TaggedStruct('P', { p: Schema.Int }),
          Schema.TaggedStruct('Q', { q: Schema.Int }),
        ]),
      }),
      Schema.TaggedStruct('B', { sub: Schema.String }),
    ]),
  })

  const ConflictingNestedUnion = Schema.Struct({
    step: Schema.Union([
      Schema.TaggedStruct('A', {
        sub: Schema.Union([
          Schema.TaggedStruct('P', { p: Schema.Int }),
          Schema.TaggedStruct('R', { x: Schema.Int }),
        ]),
      }),
      Schema.TaggedStruct('B', {
        sub: Schema.Union([
          Schema.TaggedStruct('R', { p: Schema.Int }),
          Schema.TaggedStruct('S', { s: Schema.Int }),
        ]),
      }),
    ]),
  })

  it('refuses writing step.sub.x when step holds variant B (whose sub only declares y)', () => {
    const WriteSubX = Transition.make({
      state: SharedFieldUnion,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ input }) => [
        { _tag: 'WriteEquation' as const, target: ['step', 'sub', 'x'], value: input.v },
      ],
    })
    const refused = Transition.step(WriteSubX, { step: { _tag: 'B', sub: { y: 2 } } }, { v: 99 })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Unwritable')

    const allowed = Result.getOrThrow(
      Transition.step(WriteSubX, { step: { _tag: 'A', sub: { x: 1 } } }, { v: 99 }),
    )
    expect(allowed.state).toEqual({ step: { _tag: 'A', sub: { x: 99 } } })
  })

  it('checks nested unions inside a shared field (refusing variant Q and variant B, allowing A.P)', () => {
    const WriteInnerP = Transition.make({
      state: NestedUnionShared,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ input }) => [
        { _tag: 'WriteEquation' as const, target: ['step', 'sub', 'p'], value: input.v },
      ],
    })
    const refusedQ = Transition.step(
      WriteInnerP,
      { step: { _tag: 'A', sub: { _tag: 'Q', q: 1 } } },
      { v: 7 },
    )
    expect(Result.isFailure(refusedQ) && refusedQ.failure.why._tag).toBe('Unwritable')

    const refusedB = Transition.step(WriteInnerP, { step: { _tag: 'B', sub: 'hi' } }, { v: 7 })
    expect(Result.isFailure(refusedB) && refusedB.failure.why._tag).toBe('Unwritable')

    const allowedAP = Result.getOrThrow(
      Transition.step(WriteInnerP, { step: { _tag: 'A', sub: { _tag: 'P', p: 1 } } }, { v: 7 }),
    )
    expect(allowedAP.state).toEqual({ step: { _tag: 'A', sub: { _tag: 'P', p: 7 } } })
  })

  it('refuses a write when two branches have conflicting inner union checks', () => {
    const walked = variantChecks(ConflictingNestedUnion.ast, ['step', 'sub', 'p'])
    expect(Result.isFailure(walked)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H8 & L1: oneWriter precision/completeness, Machine.compose start, attach preservation
// ---------------------------------------------------------------------------
describe('H8 & L1: oneWriter, compose start, and attach preservation', () => {
  const SubA = Machine.make({
    states: Machine.states({ A1: { a: Schema.Int } }),
    start: ({ state }) => state.A1({ a: 1 }),
    transitions: ({ state, from }) => ({
      IncA: from(state.A1).to(state.A1, ({ state: s }) => ({ a: Num.add(s.a, 1) })),
    }),
  })
  const SubB = Machine.make({
    states: Machine.states({ B1: { b: Schema.Int } }),
    start: ({ state }) => state.B1({ b: 2 }),
    transitions: ({ state, from }) => ({
      IncB: from(state.B1).to(state.B1, ({ state: s }) => ({ b: Num.add(s.b, 1) })),
    }),
  })

  it('allows disjoint states to share a child field name or mix a child with a plain struct', () => {
    const TwoChildren = Machine.make({
      states: Machine.states({
        One: { sub: SubA },
        Two: { sub: SubB },
      }),
      start: ({ state }) => state.One(),
      transitions: ({ state, from }) => ({
        Switch: from(state.One).to(state.Two),
      }),
    })
    const stepped = Result.getOrThrow(
      Machine.dispatch(TwoChildren, TwoChildren.states.One(), { _tag: 'IncA', input: {} }),
    )
    expect(stepped.state).toEqual({ _tag: 'One', sub: { _tag: 'A1', a: 2 } })

    const MixedUnion = Schema.Union([
      Schema.TaggedStruct('One', { sub: SubA.stateSchema }),
      Schema.TaggedStruct('Two', { sub: Schema.Struct({ x: Schema.Int }) }),
    ])
    const BumpTwoSubX = Transition.make({
      state: MixedUnion,
      input: Schema.Struct({}),
      when: ({ state: s }) => Eq.is(s._tag, 'Two'),
      apply: () => [{ _tag: 'WriteEquation' as const, target: ['sub', 'x'], value: Expr.lit(9) }],
    })
    const Mixed = Machine.make({
      states: Machine.states({
        One: { sub: SubA },
        Two: { sub: Schema.Struct({ x: Schema.Int }) },
      }),
      start: ({ state }) => state.One(),
      transitions: ({ state, from }) => ({
        GoTwo: from(state.One).to(state.Two, () => ({ sub: { x: 0 } })),
        BumpTwoSubX,
      }),
    })
    expect(
      Result.getOrThrow(
        Machine.dispatch(Mixed, Mixed.states.Two({ sub: { x: 1 } }), {
          _tag: 'BumpTwoSubX',
          input: {},
        }),
      ).state,
    ).toEqual({ _tag: 'Two', sub: { x: 9 } })
  })

  it('refuses Transition.opaque whole-state writes, setAt, and If-wrapped patches against placed children', () => {
    const ChildState = Schema.Struct({ count: Schema.Int })
    const ChildM = Machine.make({
      state: ChildState,
      start: { count: 0 },
      transitions: {
        Inc: Transition.make({
          state: ChildState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.count, 1)],
        }),
      },
    })
    const ParentLiftState = Schema.Struct({ title: Schema.String, child: ChildState })
    expect(() =>
      Machine.compose({
        state: ParentLiftState,
        transitions: {
          ClobberAll: Transition.opaque({
            name: 'clobberAll',
            state: ParentLiftState,
            input: Schema.Struct({}),
            reads: ({ state }) => [state],
            writes: ({ state }) => [state],
            run: s => ({ ...s, child: { count: 999 } }),
          }),
        },
        children: {
          C: Machine.lift(Path.from(ParentLiftState).child, ChildM),
        },
      }),
    ).toThrow(/only that child's own transitions write/)

    const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const Rows = Arr.keyed(Row, e => e.id)
    const RowM = Machine.make({
      state: Row,
      transitions: {
        Bump: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.qty, 1)],
        }),
      },
    })
    const EachParentState = Schema.Struct({ lines: Rows })
    expect(() =>
      Machine.compose({
        state: EachParentState,
        transitions: {
          OverwriteRow: Transition.make({
            state: EachParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.setAt(state.lines, 0, { id: 'a', qty: 999 })],
          }),
        },
        children: {
          L: Machine.each(Path.from(EachParentState).lines, RowM),
        },
      }),
    ).toThrow(/only that child's own transitions write/)

    expect(() =>
      Machine.compose({
        state: EachParentState,
        transitions: {
          SneakyPatch: Transition.make({
            state: EachParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => {
              const patchEq = Transition.patch(state.lines, 'a', () => ({ qty: 999 }))
              return [
                Transition.set(
                  state.lines,
                  Expr.when(true, { then: patchEq.value, else: state.lines }),
                ),
              ]
            },
          }),
        },
        children: {
          L: Machine.each(Path.from(EachParentState).lines, RowM),
        },
      }),
    ).toThrow(/only that child's own transitions write/)
  })

  it('L1: Machine.compose accepts start, and Machine.attach preserves lazyChildren and states', () => {
    const Counter = Schema.Struct({ n: Schema.Int })
    const Inc = Transition.make({
      state: Counter,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const Extra = Machine.make({
      state: Counter,
      transitions: {
        Reset: Transition.make({
          state: Counter,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, 0)],
        }),
      },
    })
    const composed = Machine.compose({
      state: Counter,
      start: { n: 5 },
      transitions: { Inc },
      lazyChildren: { Lazy: async () => Extra },
    })
    expect(composed.start).toEqual(Option.some({ n: 5 }))

    const attachedComposed = Machine.attach(composed, 'Extra', Extra)
    expect(attachedComposed.start).toEqual(Option.some({ n: 5 }))
    expect(attachedComposed.lazyChildren).toBe(composed.lazyChildren)

    const ExtraForStates = Machine.make({
      state: SubA.stateSchema,
      transitions: {
        Noop: Transition.make({
          state: SubA.stateSchema,
          input: Schema.Struct({}),
          apply: () => [],
        }),
      },
    })
    const attachedStates = Machine.attach(SubA, 'E', ExtraForStates)
    expect(attachedStates.states).toBe(SubA.states)
    expect(attachedStates.states.A1({ a: 3 })).toEqual({ _tag: 'A1', a: 3 })
  })
})

// ---------------------------------------------------------------------------
// H9: Machine.records
// ---------------------------------------------------------------------------
describe('H9: Machine.records accepts every record Transition.step emits', () => {
  const RecState = Schema.Struct({
    maybeItems: Schema.NullOr(Schema.Array(Schema.Int)),
    maybeName: Schema.NullOr(Schema.String),
    a: Schema.NullOr(Schema.String),
    b: Schema.NullOr(Schema.String),
    x: Schema.Int,
    y: Schema.Int,
    optKey: Schema.optionalKey(Schema.String),
  })
  const base: typeof RecState.Type = {
    maybeItems: null,
    maybeName: 'alice',
    a: null,
    b: 'bob',
    x: 10,
    y: 0,
  }

  it('handles Opt.getOrElse with a literal fallback or two nullable operands', () => {
    const EmitCoalesce = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Named', { label: Opt.getOrElse(state.maybeName, 'anon') }),
      ],
    })
    const r1 = Result.getOrThrow(Transition.step(EmitCoalesce, base, {}))
    const rec1 = Machine.records(EmitCoalesce)
    expect(Schema.is(rec1)(r1.emitted[0])).toBe(true)
    expect(Schema.is(rec1)({ _tag: 'Named', label: 'anon' })).toBe(true)
    expect(Schema.is(rec1)({ _tag: 'Named', label: null })).toBe(false)

    const EmitBothNull = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Both', { v: Opt.getOrElse(state.a, state.b) })],
    })
    const rec2 = Machine.records(EmitBothNull)
    const r2 = Result.getOrThrow(Transition.step(EmitBothNull, base, {}))
    const r2Null = Result.getOrThrow(Transition.step(EmitBothNull, { ...base, b: null }, {}))
    expect(Schema.is(rec2)(r2.emitted[0])).toBe(true)
    expect(Schema.is(rec2)(r2Null.emitted[0])).toBe(true)
  })

  it('handles Num.div and Num.rem with onZero: null', () => {
    const EmitDivRem = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Div', {
          q: Num.div(state.x, state.y, { rounding: 'toward-zero', onZero: 'null' }),
          r: Num.rem(state.x, state.y, { onZero: 'null' }),
        }),
      ],
    })
    const stepped = Result.getOrThrow(Transition.step(EmitDivRem, base, {}))
    expect(stepped.emitted).toEqual([{ _tag: 'Div', q: null, r: null }])
    expect(Schema.is(Machine.records(EmitDivRem))(stepped.emitted[0])).toBe(true)
  })

  it('handles Rows folds over a nullable list', () => {
    const EmitFolds = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Folds', {
          c: Arr.count(state.maybeItems),
          a: Arr.any(state.maybeItems, e => Ord.gt(e, 0)),
        }),
      ],
    })
    const stepped = Result.getOrThrow(Transition.step(EmitFolds, base, {}))
    expect(stepped.emitted).toEqual([{ _tag: 'Folds', c: null, a: null }])
    expect(Schema.is(Machine.records(EmitFolds))(stepped.emitted[0])).toBe(true)
  })

  it('handles a fold over a filtered nullable list', () => {
    const EmitTotal = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => {
        const kept = Arr.keep(state.maybeItems, n => Ord.gt(n, 1))
        return [Transition.emit('Total', { v: Arr.sum(kept, n => n) })]
      },
    })
    const record = Machine.records(EmitTotal)
    const inputs = [
      [null, null],
      [[0, 2, 3], 5],
    ] as const
    for (const [maybeItems, expected] of inputs) {
      const { emitted } = Result.getOrThrow(Transition.step(EmitTotal, { ...base, maybeItems }, {}))
      expect(emitted).toEqual([{ _tag: 'Total', v: expected }])
      expect(Schema.is(record)(emitted[0])).toBe(true)
    }
  })

  it('handles absent Schema.optionalKey paths as nullable', () => {
    const EmitOptKey = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Opt', { note: state.optKey })],
    })
    const stepped = Result.getOrThrow(Transition.step(EmitOptKey, base, {}))
    expect(stepped.emitted).toEqual([{ _tag: 'Opt', note: null }])
    expect(Schema.is(Machine.records(EmitOptKey))(stepped.emitted[0])).toBe(true)
  })

  it('keeps the absence of a field read from a required record', () => {
    const emit = Transition.make({
      state: Schema.Struct({ row: Schema.Struct({ n: Schema.optionalKey(Schema.Int) }) }),
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Opt', {
          next: Num.add(
            Rec.get(state.row, row => row.n),
            1,
          ),
        }),
      ],
    })
    const accepts = Schema.is(Machine.records(emit))
    for (const row of [{}, { n: 2 }]) {
      const { emitted } = Result.getOrThrow(Transition.step(emit, { row }, {}))
      expect(emitted).toEqual([{ _tag: 'Opt', next: row.n === undefined ? null : 3 }])
      expect(accepts(emitted[0])).toBe(true)
    }
    expect(accepts({ _tag: 'Opt', next: '3' })).toBe(false)
  })

  it('handles two conditional emits sharing the same tag', () => {
    const EmitDupTag = Transition.make({
      state: RecState,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Log', { msg: 'pos' }, { when: Ord.gt(state.x, 0) }),
        Transition.emit('Log', { msg: 'nonpos' }, { when: Ord.lte(state.x, 0) }),
      ],
    })
    const rec = Machine.records(EmitDupTag)
    const rPos = Result.getOrThrow(Transition.step(EmitDupTag, base, {}))
    const rNonPos = Result.getOrThrow(Transition.step(EmitDupTag, { ...base, x: 0 }, {}))
    expect(Schema.is(rec)(rPos.emitted[0])).toBe(true)
    expect(Schema.is(rec)(rNonPos.emitted[0])).toBe(true)
    expect(Schema.is(rec.cases.Log)(rPos.emitted[0])).toBe(true)
    expect(Schema.is(rec.cases.Log)(rNonPos.emitted[0])).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H10, M3, M5: Machine.diagram on states root with child, optionalKey, answers check
// ---------------------------------------------------------------------------
describe('H10, M3, M5: Machine.states diagram, optionalKey, and answers leaving check', () => {
  it('H10: Machine.diagram renders placed children inside a single-state Machine.states root with no own from transitions', () => {
    const ChildFlow = Machine.make({
      states: Machine.states({
        Waiting: {},
        Done: {},
      }),
      start: ({ state }) => state.Waiting(),
      transitions: ({ state, from }) => ({
        Finish: from(state.Waiting).to(state.Done),
      }),
    })
    const RootApp = Machine.make({
      states: Machine.states({
        App: { flow: ChildFlow },
      }),
      start: ({ state }) => state.App(),
    })
    const drawn = Machine.diagram(RootApp)
    expect(drawn).toContain('state App {')
    expect(drawn).toContain('state "flow" as place0 {')
    expect(drawn).toContain('place0_Waiting --> place0_Done: Finish')
    expect(drawn).toContain('[*] --> App')
    const reach = Machine.reachability(RootApp)
    expectTypeOf(reach.start[0]!.name).toEqualTypeOf<'App'>()
    expect(reach.start.map(p => p.name)).toEqual(['App'])
    expect(reach.children).toHaveLength(1)
    expect(reach.children[0]!.answer.deadEnds.map(p => p.name)).toEqual(['Done'])
    const table = Machine.phaseTable(RootApp)
    expectTypeOf(table.rows[0]!.phase.name).toEqualTypeOf<'App'>()
    expect(table.rows.map(row => row.phase)).toEqual([RootApp.states.App])
    expect(table.children).toHaveLength(1)
    expect(table.format()).toContain('Finish')
  })

  it('M3: Machine.states allows omitting Schema.optionalKey fields in constructors and .to transitions', () => {
    const OptFieldM = Machine.make({
      states: Machine.states({
        Idle: {},
        Editing: { title: Schema.String, note: Schema.optionalKey(Schema.String) },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Start: from(state.Idle).to(state.Editing, () => ({ title: 'hi' })),
      }),
    })
    const constructed = OptFieldM.states.Editing({ title: 'hi' })
    expect(constructed).toEqual({ _tag: 'Editing', title: 'hi' })
    expect(Schema.is(OptFieldM.stateSchema)(constructed)).toBe(true)
    const stepped = Result.getOrThrow(
      Machine.dispatch(OptFieldM, OptFieldM.states.Idle(), { _tag: 'Start', input: {} }),
    )
    expect(stepped.state).toEqual({ _tag: 'Editing', title: 'hi' })
    expect(Schema.is(OptFieldM.stateSchema)(stepped.state)).toBe(true)
  })

  it('M5: Machine.states answers rejects a custom Transition.make arm that cannot run in that state', () => {
    const StateUnion = Schema.Union([
      Schema.TaggedStruct('Idle', {}),
      Schema.TaggedStruct('Paying', { id: Schema.String }),
    ])
    const IdleOnlyCustom = Transition.make({
      state: StateUnion,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state._tag, 'Idle'),
      apply: () => [],
    })
    expect(() =>
      Machine.make({
        states: Machine.states({
          Idle: {},
          Paying: { id: Schema.String },
        }),
        transitions: () => ({
          IdleOnly: IdleOnlyCustom,
        }),
        answers: ({ state, transitions }) => [state.Paying.answers(transitions.IdleOnly)],
      }),
    ).toThrow(/cannot answer state Paying/)
  })
})
